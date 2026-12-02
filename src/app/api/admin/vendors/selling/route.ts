import { requireRole } from '@/lib/auth'
import { body } from '@/lib/vendor/http'
import { saveSellingSettings, sellingSettingsView } from '@/lib/vendor-orders/admin'

export const dynamic = 'force-dynamic'

// GET → the selling settings in force, the changes waiting for their day, today in Nepal, and the
// history with who and when. POST { <field>: value, ..., effectiveOn? } saves them: the only door
// for every VENDOR_ setting but the two live switches. effectiveOn (YYYY-MM-DD, Nepal) dates a
// change of the default rate or the floor; every other setting applies at once.
export async function GET() {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  return Response.json(await sellingSettingsView())
}

export async function POST(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { effectiveOn, ...fields } = await body(req)
  const r = await saveSellingSettings(fields, guard.user.sub, typeof effectiveOn === 'string' ? effectiveOn : undefined)
  if ('error' in r) return Response.json({ error: r.error }, { status: 400 })
  return Response.json({ ...r, view: await sellingSettingsView() })
}
