import { requireVendor } from '@/lib/vendor/context'
import { forbidden, notFound } from '@/lib/vendor/http'
import { topUpProofName } from '@/lib/vendor/credit'
import { readPrivate } from '@/lib/vendor/private-files'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// GET: the slip of one of this vendor's top-ups, to its owner only. Never cached, never sniffed.
export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (gate.access.isPlatform) return notFound()
  if (!gate.access.can('credit.view')) return forbidden()
  const name = await topUpProofName(gate.access, id)
  const file = name ? await readPrivate('vendor-topups', name) : null
  if (!file) return notFound()
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      'Content-Type': file.type,
      'Content-Length': String(file.bytes.length),
      'Content-Disposition': `inline; filename="top-up-slip.${name!.split('.')[1]}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
