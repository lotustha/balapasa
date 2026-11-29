import { getCurrentUser } from '@/lib/auth'
import { submitApplication, resendApplicationVerification } from '@/lib/vendor/apply'
import { body } from '@/lib/vendor/http'

// POST /api/vendor/apply: a logged-in person applies to become a vendor.
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  const result = await submitApplication(user.sub, await body(req))
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json({ vendorId: result.vendorId, submitted: result.submitted }, { status: 201 })
}

// PUT /api/vendor/apply: send the "confirm your email" link again.
export async function PUT() {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  return Response.json({ sent: await resendApplicationVerification(user.sub) })
}
