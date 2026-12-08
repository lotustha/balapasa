import { saveFile, recordMediaAsset } from '@/lib/upload'
import { getCurrentUser, requireRole } from '@/lib/auth'
import { acceptStream, acceptUpload, type Accepted } from '@/lib/video/store'
import { cappedFormData, declaredTooBig, isRawVideo } from '@/lib/video/request'
import { FFMPEG_MISSING, VIDEO_FORM_TOO_BIG } from '@/lib/video/rules.mjs'

const IMAGE_MAX = 10  * 1024 * 1024   // 10 MB

// A video is checked (it must really be one) and answered with the address its web copy will
// have; the copy is made in the background (src/lib/video/store.ts). `status` says which:
// 'processing' = not playable yet, 'stored' = kept as uploaded because ffmpeg is missing.
function videoAnswer(taken: Accepted) {
  if (!taken.ok) return Response.json({ error: taken.error }, { status: taken.status })
  return Response.json({
    url: taken.url, type: 'video',
    status: taken.state === 'PROCESSING' ? 'processing' : 'stored',
    ...(taken.ffmpeg ? {} : { warning: FFMPEG_MISSING }),
  })
}

// POST, one of:
//   a video as the request body itself (Content-Type: video/..., optional ?name=<product name>):
//     up to 200 MB, written to the disk as it arrives and cut off at the limit while it is read;
//   a multipart form with `file` (and optionally `name`): a picture up to 10 MB. A video inside
//     a form still works while the whole form is under 12 MB; nothing larger is ever read.
export async function POST(req: Request) {
  // Not covered by the middleware (see its matcher), so the check lives here.
  const guard = await requireRole('STAFF')
  if ('error' in guard) return guard.error
  const me = await getCurrentUser()

  if (isRawVideo(req)) {
    const tooBig = declaredTooBig(req)
    if (tooBig) return tooBig
    if (!req.body) return Response.json({ error: 'No file provided' }, { status: 400 })
    const baseName = new URL(req.url).searchParams.get('name')?.trim() || undefined
    return videoAnswer(await acceptStream(req.body, { baseName, uploadedBy: me?.sub ?? null }))
  }

  const form = await cappedFormData(req)
  if (form === 'too-big-video') return Response.json({ error: VIDEO_FORM_TOO_BIG }, { status: 413 })
  if (form === 'too-big') return Response.json({ error: 'File too large (max 10 MB for a picture)' }, { status: 413 })
  const file = form?.get('file')
  if (!file || typeof file === 'string') return Response.json({ error: 'No file provided' }, { status: 400 })

  const isImage = file.type.startsWith('image/')
  const isVideo = file.type.startsWith('video/')
  if (!isImage && !isVideo) {
    return Response.json({ error: 'Only image or video files are allowed' }, { status: 400 })
  }
  if (isImage && file.size > IMAGE_MAX) {
    return Response.json({ error: 'File too large (max 10 MB)' }, { status: 400 })
  }

  // Optional product name → SEO-friendly stored filename (e.g. from the product form).
  const baseName = (form?.get('name') as string | null)?.trim() || undefined

  if (isVideo) return videoAnswer(await acceptUpload(file, { baseName, uploadedBy: me?.sub ?? null }))

  const saved = await saveFile(await file.arrayBuffer(), file.type || 'image/jpeg', file.name, baseName)
  await recordMediaAsset(saved, me?.sub ?? null)

  return Response.json({ url: saved.url, type: saved.kind })
}
