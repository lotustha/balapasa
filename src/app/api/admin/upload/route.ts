import { saveFile, recordMediaAsset } from '@/lib/upload'
import { getCurrentUser, requireRole } from '@/lib/auth'
import { acceptUpload } from '@/lib/video/store'
import { FFMPEG_MISSING } from '@/lib/video/rules.mjs'

const IMAGE_MAX = 10  * 1024 * 1024   // 10 MB
const VIDEO_MAX = 200 * 1024 * 1024   // 200 MB

export async function POST(req: Request) {
  // Not covered by the middleware (see its matcher), so the check lives here.
  const guard = await requireRole('STAFF')
  if ('error' in guard) return guard.error

  const form = await req.formData()
  const file = form.get('file') as File | null
  if (!file) return Response.json({ error: 'No file provided' }, { status: 400 })

  const isImage = file.type.startsWith('image/')
  const isVideo = file.type.startsWith('video/')
  if (!isImage && !isVideo) {
    return Response.json({ error: 'Only image or video files are allowed' }, { status: 400 })
  }

  const maxSize = isVideo ? VIDEO_MAX : IMAGE_MAX
  if (file.size > maxSize) {
    return Response.json({ error: `File too large (max ${isVideo ? '200' : '10'} MB)` }, { status: 400 })
  }

  // Optional product name → SEO-friendly stored filename (e.g. from the product form).
  const baseName = (form.get('name') as string | null)?.trim() || undefined
  const me = await getCurrentUser()

  // A video is checked (it must really be one) and answered with the address its web copy will
  // have; the copy is made in the background (src/lib/video/store.ts). `status` says which:
  // 'processing' = not playable yet, 'stored' = kept as uploaded because ffmpeg is missing.
  if (isVideo) {
    const taken = await acceptUpload(file, { baseName, uploadedBy: me?.sub ?? null })
    if (!taken.ok) return Response.json({ error: taken.error }, { status: taken.status })
    return Response.json({
      url: taken.url, type: 'video',
      status: taken.state === 'PROCESSING' ? 'processing' : 'stored',
      ...(taken.ffmpeg ? {} : { warning: FFMPEG_MISSING }),
    })
  }

  const saved = await saveFile(await file.arrayBuffer(), file.type || 'image/jpeg', file.name, baseName)
  await recordMediaAsset(saved, me?.sub ?? null)

  return Response.json({ url: saved.url, type: saved.kind })
}
