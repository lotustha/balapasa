'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, ArrowDown, ArrowUp, Check, CheckCircle2, Eye, EyeOff, LayoutTemplate, Loader2, Monitor, Palette,
  RotateCcw, Smartphone, Tablet, Upload,
} from 'lucide-react'
import { themeColors, themeWarnings } from '@/lib/theme/css'
import {
  CHROME_OPTIONS, DECOR_OPTIONS, FONT_OPTIONS, HOME_SECTIONS, LAYOUT_OPTIONS, MARKET_HOME_SECTIONS, PRESETS,
  RADIUS_OPTIONS, SHELL_OPTIONS, normalizeTheme,
  type LayoutKey, type Shell, type ThemeConfig, type ThemeSetting,
} from '@/lib/theme/presets'
import { frameStep, layoutDialog, layoutKey, previewPages, searchWord, withPreset } from '@/lib/market/appearance-editor'

const DEVICES = [
  ['desktop', Monitor, '100%'], ['tablet', Tablet, '820px'], ['phone', Smartphone, '390px'],
] as const
const ROLES = [
  ['dominant', '60%', 'Background', 'The page itself. Keep it calm.'],
  ['secondary', '30%', 'Cards', 'Product cards, panels and menus.'],
  ['accent', '10%', 'Accent', 'Buttons, prices and badges.'],
] as const

const same = (a: ThemeConfig, b: ThemeConfig) => JSON.stringify(a) === JSON.stringify(b)

type FrameReport = { shell?: unknown; marketHome?: unknown; preview?: unknown }
type LayoutChange = { from: Shell; to: Shell }

/** A tiny picture of a theme: page, header, cards and a button in its own colours. */
function Swatch({ theme }: { theme: ThemeConfig }) {
  const c = themeColors(theme)
  const radius = { sharp: 1, soft: 4, round: 7, pill: 10 }[theme.radius]
  return (
    <div className="h-24 w-full p-2 flex flex-col gap-1.5" style={{ background: c.bg }}>
      <div className="h-3 flex items-center px-1.5 gap-1" style={{ background: c.chromeBg, borderRadius: radius / 2 }}>
        <span className="w-4 h-1 rounded-full" style={{ background: c.chromeFg, opacity: 0.8 }} />
        <span className="ml-auto w-2 h-1 rounded-full" style={{ background: c.chromeFg, opacity: 0.5 }} />
      </div>
      <div className="flex-1 grid grid-cols-3 gap-1.5">
        {[0, 1, 2].map(i => (
          <div key={i} className="flex flex-col justify-end p-1 gap-0.5" style={{ background: c.surface, borderRadius: radius, border: `1px solid ${c.dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'}` }}>
            <span className="h-1 w-3/4 rounded-full" style={{ background: c.ink, opacity: 0.55 }} />
            <span className="h-1.5 w-1/2" style={{ background: i === 1 ? c.accent : c.accentText, borderRadius: radius / 2 }} />
          </div>
        ))}
      </div>
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="p-5 border-b border-slate-100">
      <h2 className="font-heading font-bold text-sm text-slate-900">{title}</h2>
      {hint && <p className="text-xs text-slate-500 mt-0.5 mb-3">{hint}</p>}
      <div className={hint ? '' : 'mt-3'}>{children}</div>
    </section>
  )
}

function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: Record<string, { label: string; hint?: string }>; onChange: (v: T) => void
}) {
  const id = `choice-${label.replace(/\W+/g, '-').toLowerCase()}`
  return (
    <div className="mb-3 last:mb-0">
      <label htmlFor={id} className="block text-xs font-semibold text-slate-600 mb-1">{label}</label>
      <select id={id} value={value} onChange={e => onChange(e.target.value as T)}
        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white text-slate-800 outline-none focus:border-primary cursor-pointer">
        {Object.entries(options).map(([key, o]) => (
          <option key={key} value={key}>{o.label}{o.hint ? `: ${o.hint}` : ''}</option>
        ))}
      </select>
    </div>
  )
}

/** The homepage sections of either layout: shown ones in order with arrows, hidden ones below. */
function SectionList<S extends string>({ labels, order, onChange }: {
  labels: Record<S, string>; order: S[]; onChange: (order: S[]) => void
}) {
  const hidden = (Object.keys(labels) as S[]).filter(s => !order.includes(s))
  const move = (i: number, by: number) => {
    const next = [...order]
    const j = i + by
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }
  return (
    <ul className="space-y-1.5">
      {order.map((id, i) => (
        <li key={id} className="flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-50 border border-slate-100">
          <span className="flex-1 text-sm font-medium text-slate-800">{labels[id]}</span>
          <button type="button" aria-label={`Move ${labels[id]} up`} disabled={i === 0} onClick={() => move(i, -1)}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-white disabled:opacity-30 cursor-pointer"><ArrowUp size={14} /></button>
          <button type="button" aria-label={`Move ${labels[id]} down`} disabled={i === order.length - 1} onClick={() => move(i, 1)}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-white disabled:opacity-30 cursor-pointer"><ArrowDown size={14} /></button>
          <button type="button" aria-label={`Hide ${labels[id]}`} onClick={() => onChange(order.filter(s => s !== id))}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-white cursor-pointer"><Eye size={14} /></button>
        </li>
      ))}
      {hidden.map(id => (
        <li key={id} className="flex items-center gap-1 px-3 py-2 rounded-xl border border-dashed border-slate-200">
          <span className="flex-1 text-sm text-slate-500">{labels[id]} (hidden)</span>
          <button type="button" aria-label={`Show ${labels[id]}`} onClick={() => onChange([...order, id])}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-50 cursor-pointer"><EyeOff size={14} /></button>
        </li>
      ))}
    </ul>
  )
}

/** Publishing a different layout is its own step: publish it, publish only the rest, or cancel. */
function LayoutDialog({ change, busy, onChoose }: {
  change: LayoutChange; busy: boolean; onChoose: (choice: 'layout' | 'keep' | 'cancel') => void
}) {
  const words = layoutDialog(change.from, change.to)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onChoose('cancel') }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onChoose])
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="layout-dialog-title"
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/40 animate-fade-in"
      onClick={() => { if (!busy) onChoose('cancel') }}>
      <div className="bg-surface rounded-3xl shadow-2xl w-full max-w-sm animate-fade-in-up" onClick={e => e.stopPropagation()}>
        <div className="p-6">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 bg-primary-bg text-primary">
              <LayoutTemplate size={18} />
            </div>
            <h2 id="layout-dialog-title" className="flex-1 font-heading font-bold text-slate-900 text-base leading-snug pt-0.5">
              {words.title}
            </h2>
          </div>
          <div className="flex flex-col gap-2 mt-6">
            <button type="button" autoFocus disabled={busy} onClick={() => onChoose('layout')}
              className="min-h-11 py-2.5 rounded-xl text-sm font-bold text-white bg-primary hover:bg-primary-dark cursor-pointer transition-colors disabled:opacity-60">
              {busy ? <Loader2 size={15} className="animate-spin inline" /> : words.publishLayout}
            </button>
            <button type="button" disabled={busy} onClick={() => onChoose('keep')}
              className="min-h-11 py-2.5 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer transition-colors disabled:opacity-60">
              {words.keepLayout}
            </button>
            <button type="button" disabled={busy} onClick={() => onChoose('cancel')}
              className="min-h-11 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer transition-colors disabled:opacity-60">
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function AppearancePage() {
  const [saved, setSaved] = useState<ThemeSetting | null>(null)
  const [theme, setTheme] = useState<ThemeConfig | null>(null)
  const [busy, setBusy] = useState<'' | 'draft' | 'publish' | 'discard'>('')
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [page, setPage] = useState<string>('/')
  const [device, setDevice] = useState<(typeof DEVICES)[number][0]>('desktop')
  const [pages, setPages] = useState(() => previewPages({ word: '', product: null, store: null, marketplace: false }))
  const [change, setChange] = useState<LayoutChange | null>(null)
  const [stuck, setStuck] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const latest = useRef<ThemeConfig | null>(null)
  // What the frame last said the server drew it with; null until it says so after a load.
  const report = useRef<FrameReport | null>(null)
  // The edited layout the frame was last reloaded for: the guard against a reload loop.
  const reloadedFor = useRef<string | null>(null)
  const syncing = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    fetch('/api/admin/theme', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('load'))))
      .then((d: ThemeSetting) => { setSaved(d); setTheme(d.draft ?? d.published) })
      .catch(() => setNotice({ ok: false, text: 'Could not load the theme. Reload the page.' }))
  }, [])

  // The Search, Product and Store addresses, looked up once. Store and Shops only with the switch on.
  useEffect(() => {
    let gone = false
    ;(async () => {
      let word = ''
      let product: string | null = null
      let store: string | null = null
      let shopName = ''
      let marketplace = false
      try {
        const d = await fetch('/api/products?limit=1&sort=newest&slim=1', { cache: 'no-store' }).then(r => r.json())
        const p = d?.products?.[0]
        if (p) {
          word = searchWord(p.name)
          product = typeof p.slug === 'string' ? p.slug : null
          if (typeof p.shop?.slug === 'string') { store = p.shop.slug; shopName = String(p.shop.name ?? '') }
        }
      } catch { /* the page is left out */ }
      try {
        for (const q of shopName ? [shopName] : ['a', 'e', 'o']) {
          const r = await fetch(`/api/shops?q=${encodeURIComponent(q)}`, { cache: 'no-store' })
          if (!r.ok) break
          marketplace = true
          const d = await r.json()
          if (!store && typeof d?.shops?.[0]?.slug === 'string') store = d.shops[0].slug
          if (store) break
        }
      } catch { /* the page is left out */ }
      if (!gone) setPages(previewPages({ word, product, store, marketplace }))
    })()
    return () => { gone = true }
  }, [])

  const post = useCallback(() => {
    if (latest.current) frame.current?.contentWindow?.postMessage({ type: 'theme-preview', theme: latest.current }, window.location.origin)
  }, [])

  const reloadFrame = useCallback(() => {
    report.current = null
    frame.current?.contentWindow?.location.reload()
  }, [])

  // The frame is brought into step with the edited theme: the server draws the layout, so a
  // different shell or Marketplace home order means saving the draft, turning the preview on
  // and reloading the frame; only a frame drawn with the edited layout is sent the colours.
  const bringIntoStep = useCallback(async () => {
    const edited = latest.current
    if (!edited || !report.current || syncing.current) return
    const step = frameStep({ edited, frame: report.current, reloadedFor: reloadedFor.current })
    if (step === 'post') { reloadedFor.current = null; setStuck(false); post(); return }
    if (step === 'stuck') { setStuck(true); return }
    syncing.current = true
    reloadedFor.current = layoutKey(edited)
    try {
      const res = await fetch('/api/admin/theme', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'draft', theme: edited }),
      })
      if (res.ok) setSaved(await res.json())
      await fetch('/api/admin/theme/preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true }),
      })
    } catch { /* the reload shows what it can; a frame still out of step is reported */ }
    syncing.current = false
    reloadFrame()
  }, [post, reloadFrame])

  // Colour, font and corner changes reach the frame at once; a layout change waits a moment, so
  // a few quick clicks on the section arrows reload the frame once.
  useEffect(() => {
    latest.current = theme
    if (!theme || !report.current) return
    if (timer.current) clearTimeout(timer.current)
    if (frameStep({ edited: theme, frame: report.current, reloadedFor: null }) === 'post') bringIntoStep()
    else timer.current = setTimeout(bringIntoStep, 400)
  }, [theme, bringIntoStep])

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow) return
      if (e.data?.type !== 'theme-preview-ready') return
      report.current = { shell: e.data.shell, marketHome: e.data.marketHome, preview: e.data.preview }
      bringIntoStep()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [bringIntoStep])

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const warnings = useMemo(() => (theme ? themeWarnings(theme) : []), [theme])

  if (!theme || !saved) {
    return (
      <div className="p-10 flex items-center gap-3 text-slate-500">
        {notice ? <><AlertTriangle size={18} className="text-red-500" /> {notice.text}</> : <><Loader2 size={18} className="animate-spin" /> Loading appearance</>}
      </div>
    )
  }

  const live = same(theme, saved.published)
  const update = (patch: Partial<ThemeConfig>) => { setNotice(null); setTheme(t => (t ? normalizeTheme({ ...t, ...patch }) : t)) }
  const preset = PRESETS[theme.preset]
  const market = theme.shell === 'marketplace'
  const publishedShell = saved.published.shell
  const standing = theme.shell !== publishedShell ? layoutDialog(publishedShell, theme.shell) : null

  async function act(action: 'draft' | 'publish' | 'discard', extra?: { confirmShell?: Shell; keepShell?: true }) {
    setBusy(action); setNotice(null)
    const before = saved!.published.shell
    try {
      const res = await fetch('/api/admin/theme', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, theme, ...extra }),
      })
      const data = await res.json()
      // Another admin published a different layout since this page loaded: ask, do not fail.
      if (res.status === 409 && data?.error === 'LAYOUT_CHANGE') { setChange({ from: data.from, to: data.to }); return }
      if (!res.ok) throw new Error(data.error ?? 'Request failed')
      setChange(null)
      setSaved(data)
      if (action === 'discard') setTheme(data.published)
      setNotice({
        ok: true,
        text: action === 'publish'
          ? (extra?.keepShell ? layoutDialog(before, theme!.shell).keptNotice
            : extra?.confirmShell || data.published.shell !== before ?'Published. Shoppers see the new layout now.'
            : 'Published. Shoppers see the new look now.')
          : action === 'draft' ? 'Draft saved. Only you can see it, here in the preview.'
          : 'Changes discarded.',
      })
      // Publish and discard turn the preview off on the server: the frame is drawn again.
      if (action !== 'draft') { reloadedFor.current = null; reloadFrame() }
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : 'Something went wrong. Try again.' })
    } finally {
      setBusy('')
    }
  }

  function choose(choice: 'layout' | 'keep' | 'cancel') {
    if (choice === 'cancel') { setChange(null); return }
    void act('publish', choice === 'layout' ? { confirmShell: change!.to } : { keepShell: true })
  }

  function publish() {
    if (theme!.shell !== saved!.published.shell) setChange({ from: saved!.published.shell, to: theme!.shell })
    else act('publish')
  }

  const width = DEVICES.find(d => d[0] === device)![2]

  return (
    <div className="flex flex-col lg:flex-row lg:h-screen bg-slate-50">
      {/* Controls */}
      <aside className="w-full lg:w-[400px] shrink-0 bg-white border-r border-slate-200 flex flex-col lg:h-full">
        <header className="p-5 border-b border-slate-100">
          <h1 className="font-heading font-extrabold text-xl text-slate-900 flex items-center gap-2">
            <Palette size={18} className="text-primary" /> Appearance
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Pick a theme, then change any colour or layout. The preview updates as you go; shoppers see nothing until you publish.
          </p>
        </header>

        <div className="flex-1 lg:overflow-y-auto">
          <Section title="Storefront layout">
            <fieldset>
              <legend className="sr-only">Storefront layout</legend>
              <div className="grid gap-2">
                {(Object.keys(SHELL_OPTIONS) as Shell[]).map(key => {
                  const on = theme.shell === key
                  return (
                    <label key={key}
                      className={`flex items-start gap-3 min-h-11 px-3 py-2.5 rounded-xl border-2 cursor-pointer transition-colors ${on ? 'border-primary bg-primary-bg/40' : 'border-slate-200 hover:border-slate-300'}`}>
                      <input type="radio" name="shell" value={key} checked={on} onChange={() => update({ shell: key })}
                        className="mt-1 accent-[var(--clr-primary)] w-4 h-4 cursor-pointer" />
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-2 text-sm font-bold text-slate-900">
                          {SHELL_OPTIONS[key].label}
                          {publishedShell === key && (
                            <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 rounded-md px-1.5 py-0.5">Published</span>
                          )}
                        </span>
                        <span className="block text-xs text-slate-500 leading-snug mt-0.5">{SHELL_OPTIONS[key].hint}</span>
                      </span>
                    </label>
                  )
                })}
              </div>
            </fieldset>
            <p className="text-xs text-slate-500 mt-3">Shoppers see the published layout. This draft is yours only.</p>
            {standing && (
              <div role="status" className="mt-3 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5">
                <p className="flex items-start gap-2 text-xs font-semibold text-amber-900">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" /> {standing.standing}
                </p>
                <button type="button" onClick={() => update({ shell: publishedShell })}
                  className="mt-1.5 ml-[22px] text-xs font-bold text-amber-900 underline underline-offset-2 hover:no-underline cursor-pointer">
                  {standing.goBack}
                </button>
              </div>
            )}
          </Section>

          <Section title="Theme" hint="A starting point for colours and style. Choosing one replaces those choices; the storefront layout stays.">
            <div className="grid grid-cols-2 gap-3">
              {Object.values(PRESETS).map(p => {
                const active = theme.preset === p.preset
                return (
                  <button key={p.preset} type="button" onClick={() => update(normalizeTheme(withPreset(theme, p.preset)))}
                    aria-pressed={active}
                    className={`text-left rounded-2xl overflow-hidden border-2 transition-all cursor-pointer ${active ? 'border-primary shadow-md' : 'border-slate-200 hover:border-slate-300'}`}>
                    <Swatch theme={p} />
                    <span className="block px-3 py-2">
                      <span className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                        {p.name} {active && <Check size={13} className="text-primary" />}
                      </span>
                      <span className="block text-[11px] text-slate-500 leading-snug mt-0.5">{p.tagline}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </Section>

          <Section title="Colours" hint="The 60-30-10 rule: mostly background, some card colour, a little accent.">
            <div className="flex h-3 rounded-full overflow-hidden border border-slate-200 mb-4" aria-hidden>
              <span style={{ width: '60%', background: theme.palette.dominant }} />
              <span style={{ width: '30%', background: theme.palette.secondary }} />
              <span style={{ width: '10%', background: theme.palette.accent }} />
            </div>
            {ROLES.map(([key, share, label, hint]) => (
              <div key={key} className="flex items-center gap-3 mb-3">
                <input type="color" aria-label={`${label} colour`} value={theme.palette[key]}
                  onChange={e => update({ palette: { ...theme.palette, [key]: e.target.value } })}
                  className="w-11 h-11 rounded-xl border border-slate-200 cursor-pointer bg-white p-1 shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-slate-800">{label} <span className="text-slate-400 font-medium">{share}</span></p>
                  <p className="text-[11px] text-slate-500">{hint}</p>
                </div>
                <input type="text" aria-label={`${label} hex code`} key={theme.palette[key]} defaultValue={theme.palette[key]} maxLength={7}
                  onChange={e => { if (/^#[0-9a-f]{6}$/i.test(e.target.value)) update({ palette: { ...theme.palette, [key]: e.target.value } }) }}
                  className="w-24 px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-lg text-slate-700 uppercase" />
              </div>
            ))}
            {warnings.map(w => (
              <p key={w} role="status" className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 rounded-xl px-3 py-2 mt-2">
                <AlertTriangle size={13} className="shrink-0 mt-0.5" /> {w}
              </p>
            ))}
            <button type="button" onClick={() => update({ palette: preset.palette })}
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer">
              <RotateCcw size={12} /> Use {preset.name}&apos;s own colours
            </button>
          </Section>

          <Section title="Style">
            <Choice label="Fonts" value={theme.font} options={FONT_OPTIONS} onChange={font => update({ font })} />
            <Choice label="Corners" value={theme.radius} options={RADIUS_OPTIONS} onChange={radius => update({ radius })} />
            <Choice label="Background decoration" value={theme.decor} options={DECOR_OPTIONS} onChange={decor => update({ decor })} />
            <Choice label="Header bar colour (Full bar header)" value={theme.chrome} options={CHROME_OPTIONS} onChange={chrome => update({ chrome })} />
          </Section>

          {market ? (
            <Section title="Layout">
              <p className="text-xs text-slate-500">These choices belong to the Classic layout and are kept for when you go back.</p>
            </Section>
          ) : (
            <Section title="Layout" hint="Each block of the storefront has its own choice.">
              {(Object.keys(LAYOUT_OPTIONS) as LayoutKey[]).map(key => (
                <Choice key={key} label={LAYOUT_OPTIONS[key].label} value={theme.layout[key] as string}
                  options={LAYOUT_OPTIONS[key].options}
                  onChange={v => update({ layout: { ...theme.layout, [key]: v } as ThemeConfig['layout'] })} />
              ))}
            </Section>
          )}

          <Section title="Homepage sections" hint="Order them with the arrows. Hidden sections stay off the homepage.">
            {market
              ? <SectionList labels={MARKET_HOME_SECTIONS} order={theme.marketHome} onChange={marketHome => update({ marketHome })} />
              : <SectionList labels={HOME_SECTIONS} order={theme.home} onChange={home => update({ home })} />}
          </Section>
        </div>

        <footer className="p-4 border-t border-slate-200 bg-white space-y-2">
          {notice && (
            <p role="status" className={`flex items-center gap-2 text-xs font-medium px-3 py-2 rounded-xl ${notice.ok ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'}`}>
              {notice.ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />} {notice.text}
            </p>
          )}
          <p className="text-[11px] text-slate-500">
            {live ? 'This is what shoppers see now.' : 'You have changes that are not published.'}
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={live || busy !== ''} onClick={publish}
              className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-primary text-white text-sm font-bold disabled:opacity-50 cursor-pointer">
              {busy === 'publish' ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />} Publish
            </button>
            <button type="button" disabled={live || busy !== ''} onClick={() => act('draft')}
              className="px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer">
              {busy === 'draft' ? <Loader2 size={15} className="animate-spin" /> : 'Save draft'}
            </button>
            <button type="button" disabled={live || busy !== ''} onClick={() => act('discard')}
              className="px-3 py-2.5 rounded-xl text-sm font-semibold text-slate-500 hover:bg-slate-50 disabled:opacity-50 cursor-pointer">
              Discard
            </button>
          </div>
        </footer>
      </aside>

      {/* Preview */}
      <div className="flex-1 min-w-0 flex flex-col min-h-[70vh]">
        <div className="flex items-start gap-2 px-4 py-2.5 bg-white border-b border-slate-200">
          <div className="flex flex-wrap gap-1 min-w-0" role="group" aria-label="Preview page">
            {pages.map(([href, label]) => (
              <button key={href} type="button" onClick={() => { if (href !== page) { report.current = null; setPage(href) } }} aria-pressed={page === href}
                className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${page === href ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="ml-auto flex gap-1 shrink-0" role="group" aria-label="Preview size">
            {DEVICES.map(([id, Icon]) => (
              <button key={id} type="button" onClick={() => setDevice(id)} aria-label={`${id} preview`} aria-pressed={device === id}
                className={`p-2 rounded-lg cursor-pointer ${device === id ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-100'}`}>
                <Icon size={15} />
              </button>
            ))}
          </div>
        </div>
        {stuck && (
          <p role="status" className="flex items-center gap-2 text-xs font-semibold text-amber-900 bg-amber-50 border-b border-amber-200 px-4 py-2">
            <AlertTriangle size={14} className="shrink-0" /> The preview could not show this layout. Reload the page.
          </p>
        )}
        <div className="flex-1 overflow-auto p-4 flex justify-center">
          <iframe ref={frame} src={page} title="Storefront preview"
            className="h-full min-h-[65vh] bg-white rounded-2xl border border-slate-200 shadow-sm transition-all duration-300"
            style={{ width, maxWidth: '100%' }} />
        </div>
      </div>

      {change && <LayoutDialog change={change} busy={busy === 'publish'} onChoose={choose} />}
    </div>
  )
}
