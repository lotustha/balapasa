'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Clock, Film, Loader2, Trash2, Upload } from 'lucide-react'
import { api, Button } from '@/components/vendor/ui'
import { nextPollMs } from '@/lib/video/rules.mjs'

export interface ProductVideoState { state: 'none' | 'processing' | 'failed' | 'queued' | 'ready'; url: string | null; poster: string | null }
interface Answer { video: ProductVideoState; ffmpeg?: boolean; warning?: string }

const MAX_BYTES = 200 * 1024 * 1024

// ── One question for the whole list ──────────────────────────────────────────
// Every row whose own upload is being converted is watched here, and all of them are asked
// about in a single request (GET /api/vendor/product-video?ids=…): 5 s after the upload, then
// less often, and not at all after five minutes. A row that is only queued to be copied from
// Daraz is not watched: nothing happens to it while this page is open.

interface Watch { since: number; tell: (v: ProductVideoState) => void; gaveUp: () => void }
const watching = new Map<string, Watch>()
let timer: ReturnType<typeof setTimeout> | null = null

function plan() {
  if (timer) return
  const now = Date.now()
  let wait: number | null = null
  for (const [id, w] of watching) {
    const next = nextPollMs(now - w.since)
    if (next === null) { watching.delete(id); w.gaveUp(); continue }
    wait = wait === null ? next : Math.min(wait, next)
  }
  if (wait === null) return
  timer = setTimeout(async () => {
    timer = null
    const ids = [...watching.keys()].slice(0, 100)
    try {
      const { videos } = await api<{ videos: Record<string, ProductVideoState> }>(`/api/vendor/product-video?ids=${ids.join(',')}`)
      for (const id of ids) {
        const video = videos[id]
        const w = watching.get(id)
        if (!video || !w) continue
        if (video.state !== 'processing') watching.delete(id)
        w.tell(video)
      }
    } catch { /* asked again at the next turn */ }
    plan()
  }, wait)
}

function watch(id: string, w: Omit<Watch, 'since'>) {
  watching.set(id, { since: Date.now(), ...w })
  plan()
  return () => {
    watching.delete(id)
    if (watching.size === 0 && timer) { clearTimeout(timer); timer = null }
  }
}

/**
 * The one video of a product, in the seller's product list: add, replace, take off. The file
 * itself is the body of POST /api/vendor/product-video/[id]; the server makes its web copy in
 * the background, and this row is asked about again (with the other rows, see above) while the
 * answer is "processing".
 */
export default function ProductVideoField({ productId, name, initial }: { productId: string; name: string; initial: ProductVideoState }) {
  const [video, setVideo] = useState<ProductVideoState>(initial)
  const [progress, setProgress] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [stalled, setStalled] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const path = `/api/vendor/product-video/${productId}`

  useEffect(() => {
    if (video.state !== 'processing' || stalled) return
    return watch(productId, { tell: setVideo, gaveUp: () => setStalled(true) })
  }, [video.state, stalled, productId])

  function upload(file: File) {
    setError(null)
    if (!file.type.startsWith('video/')) { setError('Choose a video file: MP4, MOV or WebM.'); return }
    if (file.size > MAX_BYTES) { setError('This video is larger than 200 MB.'); return }
    const xhr = new XMLHttpRequest()
    setProgress(0)
    xhr.upload.onprogress = e => { if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100)) }
    xhr.onload = () => {
      setProgress(null)
      let data: Partial<Answer> & { error?: string } = {}
      try { data = JSON.parse(xhr.responseText) } catch { /* not JSON: the status decides */ }
      if (xhr.status >= 200 && xhr.status < 300 && data.video) { setStalled(false); setVideo(data.video); setWarning(data.warning ?? null) }
      else setError(data.error ?? `The upload failed (${xhr.status}).`)
    }
    xhr.onerror = () => { setProgress(null); setError('The upload failed. Check your connection and try again.') }
    // The file itself is the request body (not a form): the server writes it to the disk as it arrives.
    xhr.open('POST', path)
    xhr.setRequestHeader('Content-Type', file.type || 'video/mp4')
    xhr.send(file)
  }

  async function remove() {
    setBusy(true); setError(null)
    try { setVideo((await api<Answer>(path, { method: 'DELETE' })).video); setStalled(false) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  const uploading = progress !== null
  const has = video.state !== 'none'
  const replaces = video.state === 'ready' || video.state === 'processing' || video.state === 'failed'
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <input ref={input} type="file" accept="video/*" className="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f) }} />
      <span className="flex items-center gap-2 text-sm font-bold text-slate-800">
        {video.state === 'ready' && video.poster
          // eslint-disable-next-line @next/next/no-img-element -- a small cover of the shop's own video
          ? <img src={video.poster} alt="" width={44} height={44} className="w-11 h-11 rounded-lg object-cover bg-slate-100" loading="lazy" />
          : <Film size={16} className="text-slate-500" aria-hidden="true" />}
        Video
      </span>
      <p className="flex-1 min-w-40 text-sm text-slate-600" role="status">
        {uploading ? <span className="inline-flex items-center gap-1.5 tabular-nums"><Loader2 size={14} className="animate-spin" aria-hidden="true" />Uploading {progress}%. Keep this page open.</span>
          : video.state === 'processing' && stalled ? 'Still processing. Open this page again in a few minutes.'
          : video.state === 'processing' ? <span className="inline-flex items-center gap-1.5"><Loader2 size={14} className="animate-spin" aria-hidden="true" />Processing. Customers see it when it is ready.</span>
          : video.state === 'queued' ? <span className="inline-flex items-center gap-1.5"><Clock size={14} aria-hidden="true" />Video from Daraz will be copied soon.</span>
          : video.state === 'failed' ? <span className="font-bold text-red-700">This file could not be converted. Upload another one.</span>
          : video.state === 'ready' ? 'On the product page.'
          : 'None. One video per product: MP4, MOV or WebM, up to 200 MB. The first 60 seconds are shown.'}
      </p>
      <div className="flex gap-2">
        <Button variant="quiet" icon={Upload} disabled={uploading || busy} onClick={() => input.current?.click()}
          aria-label={`${replaces ? 'Replace the video' : 'Add a video'} of ${name}`}>{replaces ? 'Replace' : video.state === 'queued' ? 'Upload my own' : 'Add video'}</Button>
        {has && <Button variant="danger" icon={Trash2} busy={busy} disabled={uploading} onClick={remove}
          aria-label={video.state === 'queued' ? `Do not copy the Daraz video of ${name}` : `Remove the video of ${name}`}>Remove</Button>}
      </div>
      {error && <p role="alert" className="basis-full text-sm font-medium text-red-700">{error}</p>}
      {warning && (
        <p role="status" className="basis-full flex items-start gap-2 text-sm text-amber-800">
          <AlertTriangle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />{warning}
        </p>
      )}
    </div>
  )
}
