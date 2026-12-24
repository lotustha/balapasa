import { chargeRequest, fail } from '@/lib/phone-auth-server'
import { loadBotSettings } from '@/lib/chat-bot/run'
import { waChatInMode } from '@/lib/chat-bot/wa-rules'
import { botDigits } from '@/lib/chat-link-server'
import { signInUrl } from '@/lib/wa-signin-rules'
import { startSignIn } from '@/lib/wa-signin-server'

// POST → { url }: the WhatsApp chat with "Sign in BP-XXXXXX" filled in, and this browser's cookie.
export async function POST(req: Request) {
  const limited = chargeRequest(req, 'wa-signin')
  if (limited) return limited
  try {
    // With every WhatsApp switch off, messages to the linked number are not read at all.
    const digits = waChatInMode(await loadBotSettings()) === 'off' ? null : await botDigits()
    if (!digits) return fail('WhatsApp sign-in is not available right now. Use your email and password.', 503)
    return await startSignIn((code) => ({ url: signInUrl(digits, code) }))
  } catch (e) {
    console.error('[wa-signin] not started', e instanceof Error ? e.message : 'error')
    return fail('WhatsApp sign-in is not available right now. Use your email and password.', 503)
  }
}
