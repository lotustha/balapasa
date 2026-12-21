'use client'

import { useRef, useState } from 'react'
import Image from 'next/image'
import { Play, VolumeX } from 'lucide-react'
import { embedSrc, type VideoSource } from './useProductDetail'

/**
 * A product's video in a box its parent has already sized (position: relative, a fixed aspect
 * ratio), so nothing moves when it starts. It shows the cover picture and loads nothing of the
 * video until the customer taps: `preload="none"`, no autoplay. "Play" starts it with sound,
 * "Play muted" without; after that the browser's own controls take over.
 * A YouTube or Vimeo link gets the same cover and loads its player only on the tap.
 */
export default function ProductVideo({ v, poster, title }: { v: VideoSource; poster: string | null; title: string }) {
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const ref = useRef<HTMLVideoElement>(null)

  function start(silent: boolean) {
    setMuted(silent)
    setPlaying(true)
    const el = ref.current
    if (!el) return
    el.muted = silent
    // The tap is the customer's own, so the browser lets it play with sound.
    el.play().catch(() => { /* the controls are there to try again */ })
  }

  if (v.kind !== 'file' && playing) {
    return (
      <iframe src={`${embedSrc(v)!}${muted ? (v.kind === 'youtube' ? '&mute=1' : '&muted=1') : ''}`}
        className="absolute inset-0 w-full h-full" allow="autoplay; fullscreen" allowFullScreen title={`${title} video`} />
    )
  }

  return (
    <>
      {v.kind === 'file' ? (
        <video ref={ref} src={v.src} poster={poster ?? undefined} preload="none" playsInline
          controls={playing} muted={muted} onEnded={() => setPlaying(false)}
          onVolumeChange={e => setMuted(e.currentTarget.muted)}
          aria-label={`${title} video`}
          className="absolute inset-0 w-full h-full object-contain bg-black" />
      ) : poster ? (
        // Not through the image optimizer: a YouTube cover's host is not one it serves, and it would stop the page.
        <Image src={poster} alt="" fill sizes="(max-width:1024px) 100vw, 50vw" className="object-cover" unoptimized />
      ) : (
        <div className="absolute inset-0 bg-slate-900" />
      )}
      {!playing && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/25">
          <button type="button" onClick={() => start(false)} aria-label={`Play the video of ${title}`}
            className="flex w-16 h-16 items-center justify-center rounded-full bg-white/95 text-slate-900 shadow-xl cursor-pointer transition-transform duration-200 hover:scale-105 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            <Play size={26} className="ml-1 fill-current" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => start(true)}
            className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-full bg-black/60 text-white text-xs font-bold cursor-pointer hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            <VolumeX size={14} aria-hidden="true" /> Play muted
          </button>
        </div>
      )}
    </>
  )
}
