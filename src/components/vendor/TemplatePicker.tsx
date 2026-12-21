'use client'

import type { CSSProperties, ReactNode } from 'react'
import { Check } from 'lucide-react'
import { DEFAULT_TEMPLATE, SHOP_TEMPLATES, type ShopTemplate } from '@/lib/catalog/shop-look'

// The four store page templates as radio cards: a small drawing of each arrangement, its name and
// one sentence. Two per row on a phone, four from 640px. The drawing's coloured parts are the shop's
// colour, so the cards follow the colour chosen below. The default template carries a "Default" tag.

// The drawing's parts. Grey is a product or a line of text; the shop colour, and its light tint
// and dark shade, are the parts of each design that take the shop's colour.
const grey = 'block rounded-[2px] bg-slate-300'
const white = 'block rounded-[2px] bg-white'
const shop = 'block rounded-[2px] bg-[var(--shop)]'
const tint = 'rounded-[3px] bg-[color-mix(in_srgb,var(--shop)_14%,white)]'
const deep = 'rounded-[3px] bg-[color-mix(in_srgb,var(--shop)_62%,black)]'

/** A row of `n` product tiles, the way each design fills a row. */
function Row({ n, className = 'h-3.5', tile = grey }: { n: number; className?: string; tile?: string }) {
  const cols = { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-5' }[n]
  return <span className={`grid ${cols} gap-[2px]`}>{Array.from({ length: n }, (_, i) => <i key={i} className={`${tile} ${className}`} />)}</span>
}

const Tabs = () => <i className="block h-[3px] rounded-[2px] bg-slate-200" />

function Wireframe({ template }: { template: ShopTemplate }) {
  let body: ReactNode = null
  if (template === 'modern') body = (<>
    {/* A photo cover with the shop card over its lower edge. */}
    <span className="relative block h-6">
      <i className={`${shop} h-5 opacity-80`} />
      <i className="absolute inset-x-1.5 bottom-0 block h-2.5 rounded-[2px] bg-white shadow-sm" />
    </span>
    <Tabs />
    <Row n={5} />
    {/* The dark deals band: two wide cards, then three. */}
    <span className="grid gap-[2px] p-[3px] rounded-[3px] bg-slate-800">
      <Row n={2} className="h-2" tile="block rounded-[2px] bg-slate-600" />
      <Row n={3} className="h-2.5" tile={white} />
    </span>
    <Row n={4} className="h-2" />
  </>)
  if (template === 'classic') body = (<>
    {/* A cover band with the shop's details on a box under it. */}
    <i className={`${shop} h-4`} />
    <span className="flex items-center gap-[3px] -mt-[2px] px-1 py-[3px] rounded-b-[2px] bg-white">
      <i className="block w-2.5 h-2.5 -mt-2 rounded-full bg-white ring-1 ring-[var(--shop)]" />
      <i className={`${grey} h-[3px] w-[45%]`} />
    </span>
    <Tabs />
    <Row n={5} />
    {/* The deals band in a light tint of the shop's colour. */}
    <span className={`grid p-[3px] ${tint}`}><Row n={5} className="h-2.5" tile={white} /></span>
    {/* Category tiles: a small picture and a name. */}
    <Row n={4} className="h-1.5" tile="block rounded-[2px] bg-white ring-1 ring-slate-200" />
  </>)
  if (template === 'market') body = (<>
    {/* A compact header in the shop's dark shade, with its buttons on the right. */}
    <span className={`flex items-center gap-[3px] px-1 h-4 ${deep}`}>
      <i className="block w-2 h-2 rounded-full bg-white" />
      <i className="block h-[3px] w-[35%] rounded-[2px] bg-white/70" />
      <i className="block ml-auto h-1.5 w-2.5 rounded-[2px] bg-white" />
    </span>
    <Tabs />
    {/* Quick filter pills. */}
    <span className="flex gap-[2px]">
      <i className="block h-1.5 w-2 rounded-full bg-slate-700" />
      {[0, 1, 2, 3].map(i => <i key={i} className="block h-1.5 w-3 rounded-full bg-slate-300" />)}
    </span>
    <Row n={5} className="h-3" />
    {/* The bold deals band: two large cards, then three small. */}
    <span className={`grid gap-[2px] p-[3px] ${deep}`}>
      <Row n={2} className="h-2.5" tile={white} />
      <Row n={3} className="h-1.5" tile={white} />
    </span>
    {/* Round category chips. */}
    <span className="flex gap-[2px]">{[0, 1, 2, 3].map(i => <i key={i} className="block h-1.5 flex-1 rounded-full bg-white ring-1 ring-slate-300" />)}</span>
  </>)
  if (template === 'editorial') body = (<>
    {/* A split cover: the headline on a pale side, the picture on the other. */}
    <span className="grid grid-cols-2 gap-[2px]">
      <span className="flex flex-col justify-center gap-[2px] px-1 h-6 rounded-[2px] bg-white">
        <i className="block h-[3px] w-[80%] rounded-[2px] bg-slate-500" />
        <i className="block h-[3px] w-[60%] rounded-[2px] bg-slate-500" />
        <i className={`${shop} h-[3px] w-[40%]`} />
      </span>
      <i className={`${shop} h-6 opacity-80`} />
    </span>
    <i className="block h-2 rounded-[2px] bg-white" />
    {/* A side menu beside the sections, four products to a row. */}
    <span className="grid grid-cols-[1fr_3.5fr] gap-[2px]">
      <span className="grid content-start gap-[2px]">
        <i className="block h-5 rounded-[2px] bg-white" />
        <i className="block h-4 rounded-[2px] bg-white" />
      </span>
      <span className="grid content-start gap-[2px]">
        <Row n={4} />
        <span className={`grid p-[2px] ${tint}`}><Row n={4} className="h-3" tile={white} /></span>
      </span>
    </span>
  </>)
  return (
    <span aria-hidden="true" className="grid content-start gap-[3px] aspect-[5/4] overflow-hidden p-1.5 rounded-lg bg-slate-100">
      {body}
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
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-bold text-slate-900">{t.label}</span>
                {t.value === DEFAULT_TEMPLATE && (
                  <span className="px-1.5 py-px rounded-full bg-slate-100 text-[11px] font-bold text-slate-700">Default</span>
                )}
              </span>
              <span className="text-xs leading-snug text-slate-600">{t.hint}</span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
