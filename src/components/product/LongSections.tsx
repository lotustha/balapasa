import Image from 'next/image'
import Link from 'next/link'
import {
  CheckCircle, ChevronRight, FileText, HelpCircle, Link2, List, Package, Play, PlayCircle, RotateCcw, ShoppingBag, Truck,
} from 'lucide-react'
import DeferOnVisible from '@/components/ui/DeferOnVisible'
import { formatPrice } from '@/lib/utils'
import { productHref } from '@/lib/catalog/shop-face'
import type { ClientProduct, ClientSlimProduct } from '@/app/(shop)/products/[slug]/types'
import { embedSrc, type ProductDetail } from './useProductDetail'

/** The Classic "Fast Delivery / Returns" pair and the share buttons (WhatsApp, Facebook, X, Telegram, copy link). */
export function GuaranteesShare({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  const { mounted, effectiveEstimate, copied, copyToClipboard } = d
  return (
            <div className="glass-panel p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                {[{icon:Truck,label:'Fast Delivery',sub:(mounted && effectiveEstimate ? effectiveEstimate.short : 'Nationwide')},{icon:RotateCcw,label:'Returns',sub:'7 days'}].map(({icon:Icon,label,sub}) => (
                  <div key={label} className="flex flex-col items-center text-center p-3 rounded-2xl"
                    style={{ background:'rgba(var(--th-surface-rgb),0.50)', border:'1px solid rgba(var(--th-surface-rgb),0.72)' }}>
                    <div className="w-8 h-8 rounded-xl mb-1.5 flex items-center justify-center bg-primary-bg">
                      <Icon size={15} className="text-primary" aria-hidden="true" />
                    </div>
                    <span className="text-xs font-bold text-slate-800">{label}</span>
                    <span className="text-[10px] text-slate-400 mt-0.5">{sub}</span>
                  </div>
                ))}
              </div>
              <div className="pt-3 border-t border-white/30">
                <div className="flex items-center justify-between mb-2.5">
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Share</p>
                  <p className="text-xs text-slate-400">{p.reviewCount} love this</p>
                </div>
                <ShareButtons p={p} copied={copied} copyToClipboard={copyToClipboard} />
              </div>
            </div>
  )
}

/** The share buttons. Each opens the network's own share page in a new window; the last copies the link. */
export function ShareButtons({ p, copied, copyToClipboard }: { p: ClientProduct; copied: string | null; copyToClipboard: ProductDetail['copyToClipboard'] }) {
  return (
                <div className="flex items-center gap-2 flex-wrap">
                  {([
                    {
                      label: 'WhatsApp', color: '#25D366',
                      icon: <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>,
                      action: () => window.open(`https://wa.me/?text=${encodeURIComponent(`${p.name}\n${window.location.href}`)}`, '_blank', 'noopener,noreferrer'),
                    },
                    {
                      label: 'Facebook', color: '#1877F2',
                      icon: <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.41c0-3.025 1.792-4.696 4.533-4.696 1.313 0 2.686.236 2.686.236v2.97h-1.513c-1.491 0-1.956.93-1.956 1.886v2.267h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z"/></svg>,
                      action: () => window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(window.location.href)}`, '_blank', 'noopener,noreferrer'),
                    },
                    {
                      label: 'X / Twitter', color: 'var(--th-ink)',
                      icon: <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.737-8.835L1.254 2.25H8.08l4.259 5.63L18.244 2.25zM17.083 19.77h1.833L7.084 4.126H5.117L17.083 19.77z"/></svg>,
                      action: () => window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(p.name)}&url=${encodeURIComponent(window.location.href)}`, '_blank', 'noopener,noreferrer'),
                    },
                    {
                      label: 'Telegram', color: '#26A5E4',
                      icon: <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>,
                      action: () => window.open(`https://t.me/share/url?url=${encodeURIComponent(window.location.href)}&text=${encodeURIComponent(p.name)}`, '_blank', 'noopener,noreferrer'),
                    },
                    {
                      label: copied === 'share-link' ? 'Copied!' : 'Copy link', color: '#64748b',
                      icon: copied === 'share-link'
                        ? <CheckCircle size={15} className="text-emerald-500" />
                        : <Link2 size={15} />,
                      action: () => copyToClipboard(window.location.href, 'share-link'),
                    },
                  ] as { label: string; color: string; icon: React.ReactNode; action: () => void }[]).map(({ label, color, icon, action }) => (
                    <button key={label} onClick={action} aria-label={label} title={label}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-all hover:scale-105 cursor-pointer"
                      style={{ background:`color-mix(in srgb, ${color} 9%, transparent)`, color, border:`1px solid color-mix(in srgb, ${color} 19%, transparent)` }}>
                      {icon}
                      <span className="hidden sm:inline">{label}</span>
                    </button>
                  ))}
                </div>
  )
}

/** The description (the shop's own HTML) and the tags. */
export function DescriptionSection({ p }: { p: ClientProduct }) {
  return (
            <div className="glass-panel p-5 min-w-0 overflow-hidden" aria-labelledby="desc-heading">
              <h3 id="desc-heading" className="font-heading font-bold text-slate-900 mb-4 flex items-center gap-2 text-base">
                <FileText size={16} className="text-primary" /> Description
              </h3>
              <div className="min-w-0">
                <div className="text-slate-600 text-sm leading-relaxed rte-render"
                  dangerouslySetInnerHTML={{ __html: p.description }} />
                {p.tags.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-4 pt-4 border-t border-white/30">
                    {p.tags.map(t => <span key={t} className="px-3 py-1 rounded-full text-xs font-semibold capitalize bg-primary-bg text-primary">#{t}</span>)}
                  </div>
                )}
              </div>
            </div>
  )
}

/** The specifications table. Nothing when there are no rows. */
export function SpecsSection({ d }: { d: ProductDetail }) {
  const { specs } = d
  if (specs.length === 0) return null
  return (
              <div className="glass-panel p-5 min-w-0 overflow-hidden" aria-labelledby="specs-heading">
                <h3 id="specs-heading" className="font-heading font-bold text-slate-900 mb-4 flex items-center gap-2 text-base">
                  <List size={16} className="text-primary" /> Specifications
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <tbody>
                      {specs.map(([k, v]) => (
                        <tr key={k} className="border-b border-white/30 last:border-b-0">
                          <th className="text-left py-2 pr-4 font-semibold text-slate-700 align-top whitespace-nowrap">{k}</th>
                          <td className="py-2 text-slate-600 break-words">{v}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
  )
}

/** The generated questions, as an accordion. Nothing when there are none. */
export function FaqSection({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  const { openFaq, setOpenFaq } = d
  // FAQ — only renders when AI has generated entries. Also marked
  // up as FAQPage JSON-LD in the server page for rich snippets.
  if (!(p.faqs && p.faqs.length > 0)) return null
  return (
              <div className="glass-panel p-5" aria-labelledby="faq-heading">
                <h3 id="faq-heading" className="font-heading font-bold text-slate-900 mb-4 flex items-center gap-2 text-base">
                  <HelpCircle size={16} className="text-primary" /> Frequently Asked Questions
                </h3>
                <div className="divide-y divide-white/30">
                  {p.faqs.map((f, i) => {
                    const open = openFaq === i
                    return (
                      <div key={i} className="py-2 first:pt-0 last:pb-0">
                        <button
                          type="button"
                          onClick={() => setOpenFaq(open ? null : i)}
                          aria-expanded={open}
                          className="w-full flex items-start justify-between gap-3 py-2 text-left cursor-pointer group"
                        >
                          <span className="font-heading font-bold text-slate-800 text-sm leading-snug group-hover:text-primary transition-colors">
                            {f.q}
                          </span>
                          <ChevronRight
                            size={16}
                            className={`shrink-0 mt-0.5 text-slate-400 transition-transform ${open ? 'rotate-90 text-primary' : ''}`}
                          />
                        </button>
                        {open && (
                          <p className="text-sm text-slate-600 leading-relaxed pb-2 pr-7">{f.a}</p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
  )
}

/** "Frequently Bought Together": this product and the chosen extras, their total and one add for all. */
export function BoughtTogether({ p, d, boughtTogether }: { p: ClientProduct; d: ProductDetail; boughtTogether: ClientSlimProduct[] }) {
  const { images, effectivePrice, btSelected, setBtSelected, btSelectedItems, btSubtotal, btSavings, addItem, handleAdd, linkBase } = d
  if (boughtTogether.length === 0) return null
  return (
              <div className="glass-panel p-5" aria-labelledby="fbt-heading">
                <h3 id="fbt-heading" className="font-heading font-bold text-slate-900 mb-3 flex items-center gap-2 text-base">
                  <ShoppingBag size={16} className="text-primary" /> Frequently Bought Together
                </h3>
                <div className="flex flex-col gap-3">
                  <div className="flex items-center gap-3 p-2.5 rounded-xl bg-primary-bg/60 border border-primary/15">
                    <div className="relative w-14 h-14 rounded-xl overflow-hidden shrink-0">
                      <Image src={images[0]} alt={p.name} fill className="object-cover" sizes="56px" />
                    </div>
                    <div className="flex-grow min-w-0">
                      <p className="text-xs font-bold text-slate-800 line-clamp-2">{p.name}</p>
                      <p className="text-primary font-bold text-sm">{formatPrice(effectivePrice)}</p>
                    </div>
                    <CheckCircle size={18} className="text-primary shrink-0" />
                  </div>
                  {boughtTogether.map(item => (
                    <label key={item.id} className={`flex items-center gap-3 p-2.5 rounded-xl cursor-pointer transition-all ${btSelected.has(item.id) ? 'bg-surface/70 border border-primary/30' : 'bg-white/40 border border-white/50 hover:bg-surface/60'}`}>
                      <input type="checkbox" checked={btSelected.has(item.id)}
                        onChange={() => { const s = new Set(btSelected); if (s.has(item.id)) s.delete(item.id); else s.add(item.id); setBtSelected(s) }}
                        className="accent-primary w-4 h-4 shrink-0" aria-label={`Include ${item.name}`} />
                      <div className="relative w-14 h-14 rounded-xl overflow-hidden shrink-0">
                        <Image src={item.images[0] ?? ''} alt={item.name} fill className="object-cover" sizes="56px" />
                      </div>
                      <div className="flex-grow min-w-0">
                        <Link prefetch={false} href={productHref(linkBase, item.slug)} className="text-xs font-bold text-slate-800 line-clamp-2 hover:text-primary">{item.name}</Link>
                        <div className="flex items-center gap-1.5">
                          <p className="text-primary font-bold text-sm">{formatPrice(item.salePrice ?? item.price)}</p>
                          {item.salePrice && <p className="text-[10px] text-slate-400 line-through">{formatPrice(item.price)}</p>}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
                <div className="mt-4 pt-4 border-t border-white/40">
                  <div className="flex justify-between items-baseline mb-1">
                    <span className="text-xs text-slate-500">Bundle total</span>
                    <span className="font-heading font-extrabold text-lg text-slate-900">{formatPrice(btSubtotal)}</span>
                  </div>
                  {btSavings > 0 && (
                    <p className="text-xs font-bold text-green-600 mb-3">You save {formatPrice(btSavings)}</p>
                  )}
                  <button onClick={() => { btSelectedItems.forEach(b => addItem({ id:b.id, name:b.name, price:b.price, salePrice:b.salePrice, image:b.images[0], slug:b.slug })); handleAdd() }}
                    className="w-full py-2.5 bg-primary hover:bg-primary-dark text-white font-bold text-sm rounded-xl cursor-pointer transition-colors shadow-md shadow-primary/20">
                    Add {btSelected.size + 1} items to Cart
                  </button>
                </div>
              </div>
  )
}

/** The Classic category line at the foot of the details column. */
export function CategoryLink({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  return (
            <div className="glass-panel flex items-center gap-3 px-4 py-3" style={{ borderRadius:'1rem' }}>
              <Package size={15} className="text-slate-400" />
              <span className="text-sm text-slate-500">Category:</span>
              <Link href={`${d.linkBase ?? ''}/products?category=${p.category.slug}`} className="text-sm font-bold capitalize text-primary hover:text-primary-dark transition-colors">{p.category.name}</Link>
              <ChevronRight size={13} className="text-slate-300 ml-auto" />
            </div>
  )
}

/** "Product Video", full width, loaded when it comes near. Nothing for a product with no video. */
export function VideoSection({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  const { video, images, playingVideo, setPlayingVideo } = d
  if (!video) return null
  return (
          <DeferOnVisible minHeight={400}>
          <section className="mt-16 animate-fade-in-up" aria-labelledby="video-heading">
            <h2 id="video-heading" className="font-heading font-bold text-slate-900 text-2xl mb-6 flex items-center gap-2">
              <Play size={20} className="text-primary" /> Product Video
            </h2>
            <div className="glass-panel overflow-hidden">
              <div className="relative" style={{ paddingBottom:'56.25%' }}>
                {video.kind === 'file' ? (
                  // Uploaded file: native controls, first product image as poster.
                  <video src={video.src} controls preload="metadata" playsInline
                    poster={images[0]} className="absolute inset-0 w-full h-full object-contain bg-black" />
                ) : playingVideo ? (
                  <iframe src={embedSrc(video)!}
                    className="absolute inset-0 w-full h-full" allow="autoplay; fullscreen" allowFullScreen title={`${p.name} video`} />
                ) : (
                  <>
                    {/* YouTube has a thumbnail; Vimeo doesn't, so use a dark tile. */}
                    {video.kind === 'youtube'
                      ? <Image src={`https://img.youtube.com/vi/${video.id}/maxresdefault.jpg`} alt={`${p.name} video thumbnail`} fill className="object-cover" sizes="100vw" />
                      : <div className="absolute inset-0 bg-slate-900" />}
                    <div className="absolute inset-0 bg-black/30" />
                    <button onClick={() => setPlayingVideo(true)} className="absolute inset-0 flex items-center justify-center cursor-pointer group">
                      <div className="w-20 h-20 rounded-full bg-surface/90 flex items-center justify-center shadow-xl transition-all group-hover:scale-110 group-hover:bg-surface">
                        <PlayCircle size={40} className="text-primary fill-primary" />
                      </div>
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>
          </DeferOnVisible>
  )
}
