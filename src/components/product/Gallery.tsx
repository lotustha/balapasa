import Image from 'next/image'
import { CheckCircle, Link2, Play, X } from 'lucide-react'
import type { ClientProduct } from '@/app/(shop)/products/[slug]/types'
import { embedSrc, type ProductDetail, type VideoSource } from './useProductDetail'

// Fills its (already position:relative) parent. Iframe for YouTube/Vimeo,
// native controls for a direct file so mp4/webm actually plays.
export function VideoPlayer({ v }: { v: VideoSource }) {
  if (v.kind === 'file') {
    return (
      <video src={v.src} controls autoPlay playsInline preload="metadata"
        className="absolute inset-0 w-full h-full object-contain bg-black" />
    )
  }
  return (
    <iframe src={embedSrc(v)!} className="absolute inset-0 w-full h-full"
      allow="autoplay; fullscreen" allowFullScreen title="Product video" />
  )
}

/** The Classic gallery: thumbnails (with the video tile), the main picture, its badges, wishlist and copy link. */
export default function Gallery({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  const {
    images, allMedia, activeImg, mediaMode, setMediaMode, activeVideo, setActiveVideo, switchImg, video,
    discount, wishMsg, wished, wishLoading, toggleWishlist, copied, copyToClipboard,
  } = d
  return (
          <div className="lg:col-span-7 lg:sticky lg:top-24 min-w-0">
            <div className="flex flex-col-reverse lg:flex-row gap-3 min-w-0">

              {/* Vertical thumbnail strip (desktop) / horizontal scroll (mobile).
                  shrink-0 ONLY at lg; on mobile we need min-w-0 + max-w-full
                  so the row scrolls internally instead of pushing the page wide
                  when there are 4+ thumbnails. */}
              <div className="lg:w-20 lg:shrink-0 min-w-0 max-w-full flex lg:flex-col gap-3 overflow-x-auto lg:overflow-y-auto lg:max-h-[calc(100vh-7rem)] pb-1 lg:pb-0" style={{ scrollbarWidth: 'none' }}>
                {images.map((img, i) => (
                  <button key={i} onClick={() => { switchImg(i); setMediaMode('image'); setActiveVideo(false) }}
                    aria-label={`View image ${i+1}`}
                    className={`relative w-20 h-20 shrink-0 rounded-2xl overflow-hidden transition-all duration-200 cursor-pointer ${mediaMode==='image' && activeImg===i ? 'ring-2 ring-primary ring-offset-2 shadow-md' : 'ring-1 ring-slate-200 hover:ring-slate-400 opacity-70 hover:opacity-100'}`}>
                    <Image src={img} alt={`${p.name} view ${i+1}`} fill className="object-cover" sizes="80px" />
                  </button>
                ))}
                {video && (
                  <button onClick={() => { setMediaMode('video'); setActiveVideo(true) }}
                    aria-label="Play product video"
                    className={`relative w-20 h-20 shrink-0 rounded-2xl overflow-hidden transition-all duration-200 cursor-pointer ${mediaMode==='video' ? 'ring-2 ring-accent ring-offset-2 shadow-md' : 'ring-1 ring-slate-200 hover:ring-slate-400 opacity-70 hover:opacity-100'}`}>
                    {/* YouTube gives us a thumbnail; Vimeo/uploaded files don't,
                        so fall back to a dark tile behind the play glyph. */}
                    {video.kind === 'youtube'
                      ? <Image src={`https://img.youtube.com/vi/${video.id}/mqdefault.jpg`} alt="Product video" fill className="object-cover" sizes="80px" />
                      : <div className="absolute inset-0 bg-slate-900" />}
                    <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                      <Play size={18} className="text-white fill-white ml-0.5" />
                    </div>
                  </button>
                )}
              </div>

              {/* Main image (flex-1, square, glass framed). On desktop the
                  square is capped to the viewport height (minus the sticky
                  top offset + caption) and centred, so the whole image stays
                  in view without scrolling. Mobile keeps the full-width square. */}
              <div className="flex-1 min-w-0 relative overflow-hidden lg:max-w-[calc(100vh-9rem)] lg:mx-auto"
                style={{ borderRadius:'2rem', background:'rgba(var(--th-surface-rgb),0.50)', backdropFilter:'blur(24px) saturate(200%)', border:'1px solid rgba(var(--th-surface-rgb),0.78)', boxShadow:'0 24px 64px rgba(0,0,0,0.10)' }}>
                <div className="relative aspect-square">
                  {mediaMode === 'video' && activeVideo && video ? (
                    <>
                      <VideoPlayer v={video} />
                      <button onClick={() => { setMediaMode('image'); setActiveVideo(false) }}
                        className="absolute top-4 left-4 z-10 flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-white cursor-pointer"
                        style={{ background:'rgba(0,0,0,0.45)', backdropFilter:'blur(8px)' }}>
                        <X size={12} /> Back to photos
                      </button>
                    </>
                  ) : (
                    // Crossfade gallery: every image stays mounted, only the
                    // active one is at opacity-100. No remounts → no white
                    // flash, no flicker.
                    images.map((img, i) => (
                      <Image
                        key={img}
                        src={img}
                        alt={`${p.name} — image ${i+1}`}
                        fill
                        className={`object-cover transition-opacity duration-300 ${i === activeImg ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
                        sizes="(max-width:1024px) 100vw, 50vw"
                        priority={i === 0}
                      />
                    ))
                  )}
                  <div className="absolute top-4 left-4 flex flex-col gap-2">
                    {discount > 0 && <span className="px-3 py-1 text-white text-sm font-extrabold rounded-xl shadow-lg bg-accent">-{discount}% OFF</span>}
                    {p.isNew && <span className="px-3 py-1 bg-gradient-to-r from-cyan-500 to-primary text-white text-sm font-extrabold rounded-xl shadow-lg">New</span>}
                  </div>
                  <div className="absolute top-4 right-4 z-10 flex flex-col gap-2 items-end">
                    {wishMsg && (
                      <div className="mb-1 px-2.5 py-1.5 rounded-xl text-[10px] font-bold text-white shadow-lg whitespace-nowrap animate-fade-in"
                        style={{ background:'rgba(15,23,42,0.75)', backdropFilter: 'blur(8px)' }}>
                        {wishMsg}
                      </div>
                    )}
                    <button onClick={toggleWishlist} disabled={wishLoading} aria-label={wished ? 'Remove from wishlist' : 'Add to wishlist'}
                      className={`w-10 h-10 rounded-2xl flex items-center justify-center shadow-sm transition-all cursor-pointer disabled:opacity-60 ${wished?'bg-red-500 text-white':'text-slate-400 hover:text-red-500'}`}
                      style={!wished ? { background:'rgba(var(--th-surface-rgb),0.52)', backdropFilter:'blur(12px)' } : {}}>
                      <svg viewBox="0 0 24 24" className={`w-4 h-4 ${wished?'fill-white':'fill-none stroke-current'}`} strokeWidth={2}><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                    </button>
                    <button aria-label="Copy product link" onClick={() => copyToClipboard(window.location.href, 'gallery-link')}
                      className="w-10 h-10 rounded-2xl flex items-center justify-center shadow-sm text-slate-400 hover:text-slate-700 transition-all cursor-pointer relative"
                      style={{ background:'rgba(var(--th-surface-rgb),0.52)', backdropFilter:'blur(12px)' }}>
                      {copied === 'gallery-link'
                        ? <CheckCircle size={16} className="text-emerald-500" />
                        : <Link2 size={16} />}
                    </button>
                  </div>
                </div>
              </div>

            </div>
            <p className="hidden lg:block text-[10px] text-slate-400 mt-3 text-center">{activeImg + 1} / {allMedia.length} · click to switch</p>
          </div>
  )
}
