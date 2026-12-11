'use client'

import { Check } from 'lucide-react'
import { SHOP_THEMES, type ShopTheme } from '@/lib/catalog/shop-look'
import { FONT_OPTIONS, PRESETS } from '@/lib/theme/presets'

// The shop's own theme: the site's look, or one of its six presets, as radios. Each card shows the
// preset's page colour, panel colour and accent, set in its own heading font.

export default function ThemePicker({ value, onChange }: { value: ShopTheme | null; onChange: (t: ShopTheme | null) => void }) {
  const card = (on: boolean) => `relative flex flex-col gap-2 min-h-11 p-3 rounded-xl border bg-white text-left cursor-pointer transition-colors duration-200
    has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary
    ${on ? 'border-slate-900 ring-1 ring-slate-900' : 'border-slate-200 hover:border-slate-400'}`
  const tick = <span className="absolute top-2 right-2 grid place-items-center w-5 h-5 rounded-full bg-slate-900 text-white"><Check size={12} strokeWidth={3} aria-hidden="true" /></span>

  return (
    <fieldset>
      <legend className="sr-only">Store page theme</legend>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        <label className={card(value === null)}>
          <input type="radio" name="shop-theme" checked={value === null} onChange={() => onChange(null)} className="sr-only" />
          {value === null && tick}
          <span aria-hidden="true" className="h-8 rounded-lg border border-dashed border-slate-300 bg-slate-50" />
          <span className="text-sm font-bold text-slate-900">The site&apos;s look</span>
          <span className="text-xs text-slate-600">Changes when Bala Pasa changes its theme.</span>
        </label>
        {SHOP_THEMES.map(t => {
          const p = PRESETS[t.value]
          const on = value === t.value
          return (
            <label key={t.value} className={card(on)}>
              <input type="radio" name="shop-theme" value={t.value} checked={on} onChange={() => onChange(t.value)} className="sr-only" />
              {on && tick}
              <span aria-hidden="true" className="flex h-8 overflow-hidden rounded-lg border border-slate-200">
                <span className="flex-[3]" style={{ background: p.palette.dominant }} />
                <span className="flex-[2]" style={{ background: p.palette.secondary }} />
                <span className="flex-1" style={{ background: p.palette.accent }} />
              </span>
              <span className="text-sm font-bold text-slate-900" style={{ fontFamily: FONT_OPTIONS[p.font].heading }}>{t.label}</span>
              <span className="text-xs text-slate-600">{p.tagline}</span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
