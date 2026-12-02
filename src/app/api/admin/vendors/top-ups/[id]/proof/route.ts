import { requireRole } from '@/lib/auth'
import { notFound } from '@/lib/vendor/http'
import { topUpProofFile } from '@/lib/vendor-orders/admin'
import { readPrivate } from '@/lib/vendor/private-files'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// GET: the slip of any top-up, to an admin. Never cached, never sniffed.
export async function GET(_req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const name = await topUpProofFile((await ctx.params).id)
  const file = name ? await readPrivate('vendor-topups', name) : null
  if (!file || !name) return notFound()
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      'Content-Type': file.type,
      'Content-Length': String(file.bytes.length),
      'Content-Disposition': `inline; filename="top-up-slip.${name.split('.')[1]}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
