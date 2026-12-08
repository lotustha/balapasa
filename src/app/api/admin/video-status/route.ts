import { requireRole } from '@/lib/auth'
import { canConvert, resumePending, videoFileState } from '@/lib/video/store'
import { FFMPEG_MISSING } from '@/lib/video/rules.mjs'

export const dynamic = 'force-dynamic'

// GET ?url=<a video address from the upload route>: how far its web copy is, for the product
// form (it asks every few seconds while a video is being converted). Also says whether this
// server can convert at all, which is the form's warning when ffmpeg is not installed.
export async function GET(req: Request) {
  const guard = await requireRole('STAFF')
  if ('error' in guard) return guard.error
  const url = new URL(req.url).searchParams.get('url') ?? ''
  // A restart may have left an original waiting: asking about it takes the work up again.
  void resumePending()
  const [ffmpeg, file] = await Promise.all([canConvert(), videoFileState(url)])
  return Response.json({
    ffmpeg,
    state: file.state.toLowerCase(),
    poster: file.poster,
    ...(ffmpeg ? {} : { warning: FFMPEG_MISSING }),
  })
}
