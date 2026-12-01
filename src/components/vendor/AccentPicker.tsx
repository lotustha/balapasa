'use client'

import { Check } from 'lucide-react'
import { SHOP_ACCENTS } from '@/lib/catalog/shop-look'

// The nine shop colours, each a swatch with its name, as radios. A shop that has not chosen shows
// the colour its name gives it as the selected one.

export default function AccentPicker({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  return (
    <fieldset>
      <legend className="sr-only">Accent colour</legend>
      <div className="flex flex-wrap gap-2">
        {SHOP_ACCENTS.map(a => {
          const on = a.name === value
          return (
            <label key={a.name}
              className={`relative inline-flex items-center gap-2 min-h-11 pl-2 pr-3 rounded-xl border bg-white text-sm font-semibold text-slate-800 cursor-pointer transition-colors duration-200
                has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary
                ${on ? 'border-slate-900 ring-1 ring-slate-900' : 'border-slate-200 hover:border-slate-400'}`}>
              <input type="radio" name="shop-accent" value={a.name} checked={on} onChange={() => onChange(a.name)} className="sr-only" />
              <span aria-hidden="true" className="grid place-items-center w-[26px] h-[26px] rounded-full text-white" style={{ background: a.hex }}>
                {on && <Check size={14} strokeWidth={3} />}
              </span>
              {a.label}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
