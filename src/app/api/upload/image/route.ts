import { NextRequest } from 'next/server'
import { saveFile, recordMediaAsset } from '@/lib/upload'
import { getCurrentUser } from '@/lib/auth'
import { imageUploadRefusal } from '@/lib/upload-rules'

// Raw image bytes in, an /uploads URL out. Signed in only; see upload-rules for who may send what.
export async function POST(req: NextRequest) {
  const me = await getCurrentUser()
  const ct = req.headers.get('content-type') ?? ''
  // Refuse a stranger or a wrong type before reading the body.
  const early = imageUploadRefusal({ contentType: ct, bytes: 512, role: me?.role ?? null })
  if (early) return Response.json({ error: early.error }, { status: early.status })
  const buf = await req.arrayBuffer()
  const refusal = imageUploadRefusal({ contentType: ct, bytes: buf.byteLength, role: me!.role })
  if (refusal) return Response.json({ error: refusal.error }, { status: refusal.status })
  const saved = await saveFile(buf, ct.split(';')[0].trim())
  await recordMediaAsset(saved, me!.sub)
  return Response.json({ url: saved.url })
}
