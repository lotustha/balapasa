import { googleConfig } from '@/lib/phone-login-rules'

// GET → { google, googleServerClientId }: which sign-in options the app should show.
// Read per request, so setting the Google keys takes effect on restart without a rebuild.
export const dynamic = 'force-dynamic'

export async function GET() {
  const config = googleConfig(process.env)
  return Response.json({ google: config.enabled, googleServerClientId: config.serverClientId })
}
