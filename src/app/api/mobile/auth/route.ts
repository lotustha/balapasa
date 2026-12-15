import { NextRequest } from 'next/server'
import { passwordLogin, phonePasswordLogin } from '@/lib/password-login'
import { signInResponse } from '@/lib/phone-auth-server'

// Mobile login — returns JWT both as Set-Cookie AND in response body.
// `{ email, password }` as always; `{ phone, password }` (no email) signs in by mobile number.
export async function POST(req: NextRequest) {
  const { email, phone, password } = await req.json().catch(() => ({}))
  const byPhone = (email === undefined || email === null || email === '') && phone !== undefined && phone !== null && phone !== ''
  const result = byPhone ? await phonePasswordLogin(req, phone, password) : await passwordLogin(req, email, password)
  if ('error' in result) return result.error
  return signInResponse(result.profile)
}
