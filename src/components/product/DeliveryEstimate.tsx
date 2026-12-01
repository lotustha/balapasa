import { Loader2, MapPin, Truck } from 'lucide-react'
import { DELIVERY_CITIES } from '@/lib/delivery-zone'
import type { ProductDetail } from './useProductDetail'

/** The delivery estimate: the estimate, its note, the city select, "Use my location". Client-only parts wait for mount. */
export default function DeliveryEstimate({ d }: { d: ProductDetail }) {
  const {
    mounted, effectiveEstimate, geoStatus, showCityPicker, setShowCityPicker, geoInValley,
    deliveryCity, changeDeliveryCity, setGeoEstimate, setGeoStatus, requestLocation,
  } = d
  return (
              <div className="px-3 py-2.5 rounded-xl bg-blue-50/80 border border-blue-100 space-y-1.5">
                <div className="flex items-center gap-2.5">
                  <Truck size={16} className="text-blue-600 shrink-0" />
                  <p className="text-xs text-slate-700 flex-1 min-w-0">
                    <span className="font-bold">Estimated delivery:</span>{' '}
                    {mounted && effectiveEstimate
                      ? <span className={`font-semibold ${effectiveEstimate.sameDay ? 'text-green-700' : 'text-blue-700'}`}>{effectiveEstimate.primary}</span>
                      : <span className="text-slate-400">Calculating…</span>}
                  </p>
                </div>
                {mounted && effectiveEstimate && (
                  <p className="text-[11px] text-slate-500 leading-snug pl-[26px]">{effectiveEstimate.note}</p>
                )}
                {mounted && (
                  <div className="flex items-center gap-1.5 pl-[26px] flex-wrap">
                    <MapPin size={12} className="text-slate-400 shrink-0" aria-hidden="true" />
                    {geoStatus === 'on' && !showCityPicker ? (
                      <>
                        <span className="text-[11px] text-slate-600">
                          Detected:{' '}
                          <span className="font-semibold text-slate-700">{geoInValley ? 'Kathmandu Valley' : 'Outside the valley'}</span>
                        </span>
                        <button type="button" onClick={() => setShowCityPicker(true)}
                          className="text-[11px] font-semibold text-primary hover:underline cursor-pointer">change</button>
                      </>
                    ) : (
                      <>
                        <label htmlFor="deliver-to" className="text-[11px] text-slate-500">Deliver to</label>
                        <select
                          id="deliver-to"
                          value={deliveryCity}
                          onChange={e => { changeDeliveryCity(e.target.value); setGeoEstimate(null); setShowCityPicker(false); if (geoStatus === 'on') setGeoStatus('idle') }}
                          className="text-[11px] font-semibold text-slate-700 bg-transparent border-0 border-b border-slate-300 hover:border-slate-400 focus:border-primary outline-none cursor-pointer py-0.5 -ml-0.5"
                        >
                          {DELIVERY_CITIES.map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                        {geoStatus !== 'on' && (
                          <button type="button" onClick={requestLocation} disabled={geoStatus === 'locating'}
                            className="text-[11px] font-semibold text-primary hover:underline cursor-pointer inline-flex items-center gap-1 disabled:opacity-60">
                            {geoStatus === 'locating'
                              ? <><Loader2 size={11} className="animate-spin" /> Locating…</>
                              : <><MapPin size={11} /> Use my location</>}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
                {mounted && geoStatus === 'denied' && (
                  <p className="text-[10px] text-amber-600 pl-[26px]">Couldn&rsquo;t access location — showing estimate for your selected area.</p>
                )}
                {mounted && geoStatus === 'unsupported' && (
                  <p className="text-[10px] text-amber-600 pl-[26px]">Location isn&rsquo;t supported on this device — pick your area above.</p>
                )}
              </div>
  )
}
