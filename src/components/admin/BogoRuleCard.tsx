'use client'

import { useEffect, useState } from 'react'
import { Gift, Search, ToggleLeft, ToggleRight, Trash2, X } from 'lucide-react'
import type { DiscountRule } from '@/lib/discounts'

// One "Buy X, get Y free" rule on the Promotions page. Units of the chosen products are counted
// together; for every full group of buy + get units, the cheapest `get` of them are free. The
// discount is worked out again on the server at checkout (computeBogoDiscount).

interface Prod { id: string; name: string; images?: string[] }

const inputCls = 'w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 transition-all'

export function newBogoRule(): DiscountRule {
  return { id: crypto.randomUUID(), type: 'BUY_X_GET_Y', isActive: false, label: '', minOrder: 0, buyQty: 2, getQty: 1, productIds: [] }
}

export default function BogoRuleCard({ rule, onChange, onDelete }: {
  rule: DiscountRule; onChange: (r: DiscountRule) => void; onDelete: () => void
}) {
  const ids = rule.productIds ?? []
  const [names, setNames] = useState<Record<string, string>>({})
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Prod[]>([])

  // Names for the products already chosen.
  useEffect(() => {
    const missing = ids.filter(id => !names[id])
    if (missing.length === 0) return
    fetch(`/api/products?ids=${missing.join(',')}&admin=true&limit=50`)
      .then(r => r.json())
      .then(d => setNames(prev => ({ ...prev, ...Object.fromEntries((d.products ?? []).map((p: Prod) => [p.id, p.name])) })))
      .catch(() => {})
  }, [ids.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return }
    const t = setTimeout(() => {
      fetch(`/api/products?search=${encodeURIComponent(q.trim())}&limit=8&admin=true&status=active`)
        .then(r => r.json()).then(d => setHits(d.products ?? [])).catch(() => setHits([]))
    }, 250)
    return () => clearTimeout(t)
  }, [q])

  const buy = rule.buyQty ?? 0, get = rule.getQty ?? 0
  const valid = Number.isInteger(buy) && Number.isInteger(get) && buy >= 1 && get >= 1 && ids.length > 0
  const preview = `Buy ${buy || '?'}, get ${get || '?'} free · ${ids.length} product${ids.length === 1 ? '' : 's'}`

  return (
    <div className={`rounded-2xl border bg-white overflow-hidden ${rule.isActive ? 'border-slate-200 shadow-sm' : 'border-slate-100 opacity-70'}`}>
      <div className="h-1 bg-gradient-to-r from-violet-400 to-fuchsia-500" />
      <div className="px-5 py-4 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-violet-100 flex items-center justify-center shrink-0">
              <Gift size={16} className="text-violet-600" />
            </div>
            <div>
              <p className="font-bold text-slate-800 text-sm">Buy X, get Y free</p>
              <p className="text-[11px] text-slate-400 mt-0.5">{preview}</p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button onClick={() => onChange({ ...rule, isActive: !rule.isActive })} title={rule.isActive ? 'Switch off' : 'Switch on'}
              disabled={!rule.isActive && !valid}
              className="p-1.5 rounded-lg text-slate-400 hover:text-primary hover:bg-primary-bg disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer">
              {rule.isActive ? <ToggleRight size={20} className="text-primary" /> : <ToggleLeft size={20} />}
            </button>
            <button onClick={onDelete} title="Delete rule"
              className="p-1.5 rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 cursor-pointer">
              <Trash2 size={15} />
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Buy (units)</label>
            <input type="number" min="1" step="1" value={rule.buyQty ?? ''} className={inputCls}
              onChange={e => onChange({ ...rule, buyQty: Math.floor(Number(e.target.value)) })} />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Get free (units)</label>
            <input type="number" min="1" step="1" value={rule.getQty ?? ''} className={inputCls}
              onChange={e => onChange({ ...rule, getQty: Math.floor(Number(e.target.value)) })} />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Label (optional)</label>
            <input value={rule.label} placeholder="Buy 2 get 1 free" className={inputCls}
              onChange={e => onChange({ ...rule, label: e.target.value })} />
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Products it covers</label>
          {ids.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {ids.map(id => (
                <span key={id} className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 bg-violet-50 text-violet-700 text-xs font-semibold rounded-full">
                  {names[id] ?? 'Loading…'}
                  <button onClick={() => onChange({ ...rule, productIds: ids.filter(x => x !== id), isActive: rule.isActive && ids.length > 1 })}
                    className="p-0.5 rounded-full hover:bg-violet-100 cursor-pointer" aria-label="Remove product"><X size={12} /></button>
                </span>
              ))}
            </div>
          )}
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search Bala Pasa products to add…"
              className={`${inputCls} pl-9`} />
            {hits.length > 0 && (
              <div className="absolute z-10 mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-lg max-h-64 overflow-auto">
                {hits.filter(h => !ids.includes(h.id)).map(h => (
                  <button key={h.id} className="w-full text-left px-3.5 py-2 text-sm hover:bg-slate-50 cursor-pointer"
                    onClick={() => { setNames(p => ({ ...p, [h.id]: h.name })); onChange({ ...rule, productIds: [...ids, h.id] }); setQ(''); setHits([]) }}>
                    {h.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="text-[10px] text-slate-400 mt-1.5">
            Units of these products count together. For every {buy + get || 'full'} units in a cart, the cheapest {get || 'Y'} are free.
            Only Bala Pasa&apos;s own items in the cart count; sellers&apos; items never do. New rules start switched off.
          </p>
        </div>
      </div>
    </div>
  )
}
