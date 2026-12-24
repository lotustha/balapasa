import { getCurrentUser } from '@/lib/auth'
import { isPlaceholderEmail } from '@/lib/phone-auth'
import { submitApplication, resendApplicationVerification } from '@/lib/vendor/apply'
import { body } from '@/lib/vendor/http'

// POST /api/vendor/apply: a logged-in person applies to become a vendor.
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Not authenticated' }, { status: 401 })
  // The application is confirmed by a link sent to the account's email; a WhatsApp-only account has none.
  if (isPlaceholderEmail(user.email)) {
    return Response.json({ error: 'Selling needs an account with an email address. Sign out, create an account with your email, then apply.' }, { status: 400 })
  }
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
