import { colorHex, type ProductDetail } from './useProductDetail'

/** The option choices (colour dots or labelled buttons, one radio group per option) and the variant's SKU. */
export default function OptionPickers({ d }: { d: ProductDetail }) {
  const { options, selected, selectOption, activeVariant } = d
  if (options.length === 0) return null
  return (
                <div className="space-y-3">
                  {options.map(opt => {
                    const isColor = /^colou?r$/i.test(opt.name)
                    return (
                      <div key={opt.id}>
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                          {opt.name}{selected[opt.name] ? <span className="text-primary font-semibold normal-case ml-1">— {selected[opt.name]}</span> : ''}
                        </p>
                        <div className="flex items-center gap-2 flex-wrap" role="radiogroup" aria-label={opt.name}>
                          {opt.values.map(val => isColor ? (
                            <button key={val} onClick={() => selectOption(opt.name, val)}
                              role="radio" aria-checked={selected[opt.name]===val} aria-label={val}
                              className={`w-8 h-8 rounded-full border-2 transition-all duration-200 cursor-pointer ${selected[opt.name]===val?'border-primary scale-110 shadow-md':'border-transparent hover:scale-105'}`}
                              style={{ background: colorHex(val) }} title={val}>
                              {selected[opt.name]===val && <span className="block w-full h-full rounded-full border-2 border-white" />}
                            </button>
                          ) : (
                            <button key={val} onClick={() => selectOption(opt.name, val)}
                              role="radio" aria-checked={selected[opt.name]===val}
                              className={`px-4 py-2 rounded-xl text-sm font-bold transition-all duration-200 cursor-pointer ${selected[opt.name]===val?'bg-primary text-white shadow-md shadow-primary/25':'text-slate-600 hover:bg-surface/70'}`}
                              style={selected[opt.name]===val?{}:{ background:'rgba(var(--th-surface-rgb),0.50)', border:'1px solid rgba(var(--th-surface-rgb),0.75)' }}>
                              {val}
                            </button>
                          ))}
                        </div>
                      </div>
                    )
                  })}
                  {activeVariant?.sku && <p className="text-[10px] text-slate-400">Variant SKU: {activeVariant.sku}</p>}
                </div>
  )
}
