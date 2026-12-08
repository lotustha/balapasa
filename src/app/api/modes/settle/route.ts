import { settleModeBoundaries } from '@/lib/modes-settle'

export const dynamic = 'force-dynamic'

// POST /api/modes/settle: no body, no sign-in. A page whose next mode change has passed (ModeClock)
// calls it before refreshing itself. It rebuilds the storefront's cached pages only when a real
// boundary has passed since the last rebuild, so calling it again and again does nothing.
export async function POST() {
  const { revalidated } = await settleModeBoundaries(new Date())
  return Response.json({ revalidated }, { headers: { 'Cache-Control': 'no-store' } })
}
