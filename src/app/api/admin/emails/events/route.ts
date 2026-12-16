import { requireRole } from '@/lib/auth'
import { getEmailsOverview } from '@/lib/admin-emails'

export const dynamic = 'force-dynamic'

// Same data as /admin/emails. ADMIN, like the page. The Resend key is masked, never returned.
export async function GET() {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  return Response.json(await getEmailsOverview())
}
