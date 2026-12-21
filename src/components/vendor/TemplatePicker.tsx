'use client'

import type { CSSProperties } from 'react'
import { Check } from 'lucide-react'
import { SHOP_TEMPLATES, type ShopTemplate } from '@/lib/catalog/shop-look'

// The four store page templates as radio cards: a small drawing of each arrangement, its name and
// one sentence. Two per row on a phone, four from 640px. The drawing's coloured bar is the shop's
// colour, so the cards follow the colour chosen below.

const bar = 'block rounded-[2px] bg-slate-300'

function Wireframe({ template }: { template: ShopTemplate }) {
  const shop = 'block rounded-[2px] bg-[var(--shop)]'
  const tile = <i className={`${bar} h-5`} />
  return (
    <span aria-hidden="true" className="grid content-start gap-[3px] aspect-[4/3] p-1.5 rounded-lg bg-slate-100">
      {template === 'modern' && (<>
        <i className={`${shop} h-5`} /><i className="block h-2 -mt-2 mx-1.5 rounded-[2px] bg-white" />
        <span className="grid grid-cols-4 gap-[3px]">{tile}{tile}{tile}{tile}</span>
      </>)}
      {template === 'classic' && (<>
        <i className={`${shop} h-3.5`} /><i className={`${bar} h-[7px] w-[55%]`} />
        <span className="grid grid-cols-4 gap-[3px]">{tile}{tile}{tile}{tile}</span>
      </>)}
      {template === 'market' && (<>
        <i className={`${shop} h-2.5`} /><i className={`${bar} h-[4px] w-[70%]`} />
        <i className="block h-4 rounded-[2px] bg-slate-700" />
        <span className="grid grid-cols-4 gap-[3px]">{tile}{tile}{tile}{tile}</span>
      </>)}
      {template === 'editorial' && (<>
        <span className="grid grid-cols-2 gap-[3px]"><i className={`${bar} h-4`} /><i className={`${shop} h-4`} /></span>
        <span className="grid grid-cols-[1fr_3fr] gap-[3px]"><i className={`${bar} h-6`} /><span className="grid grid-cols-3 gap-[3px]">{tile}{tile}{tile}</span></span>
      </>)}
    </span>
  )
}

export default function TemplatePicker({ value, onChange, accentHex }: {
  value: ShopTemplate
  onChange: (t: ShopTemplate) => void
  accentHex: string
}) {
  return (
    <fieldset>
      <legend className="sr-only">Store page template</legend>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3" style={{ '--shop': accentHex } as CSSProperties}>
        {SHOP_TEMPLATES.map(t => {
          const on = t.value === value
          return (
            <label key={t.value}
              className={`relative flex flex-col gap-2 p-2.5 rounded-xl border bg-white cursor-pointer transition-colors duration-200
                has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary
                ${on ? 'border-slate-900 ring-1 ring-slate-900' : 'border-slate-200 hover:border-slate-400'}`}>
              <input type="radio" name="store-template" value={t.value} checked={on} onChange={() => onChange(t.value)} className="sr-only" />
              {on && (
                <span aria-hidden="true" className="absolute right-2 top-2 grid place-items-center w-[22px] h-[22px] rounded-full bg-slate-900 text-white">
                  <Check size={14} strokeWidth={3} />
                </span>
              )}
              <Wireframe template={t.value} />
              <span className="text-sm font-bold text-slate-900">{t.label}</span>
              <span className="text-xs leading-snug text-slate-600">{t.hint}</span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
