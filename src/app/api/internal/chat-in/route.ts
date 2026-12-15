import { NextRequest } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { chatInBody } from '@/lib/chat-bot/wa-rules'
import { handleWaIncoming } from '@/lib/chat-bot/wa-incoming'

export const dynamic = 'force-dynamic'

// Called only by the WhatsApp bot service on this server (tools/wa-notifier) with a message from a
// customer (any number that is not a commanding one). Authenticated with the shared
// WA_NOTIFY_TOKEN; without that variable set the endpoint is closed.
function authorized(req: NextRequest): boolean {
  const expected = process.env.WA_NOTIFY_TOKEN
  if (!expected) return false
  const sent = (req.headers.get('authorization') ?? '').replace(/^bearer\s+/i, '')
  const a = Buffer.from(sent), b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

// POST { id, jid, phone, name, text, kind } → { forwarded: true } once stored (a repeat of the same
// id too), or { forwarded: false, reason: 'off' } while CHATBOT_WA and WA_ORDER_UPDATES are both off.
export async function POST(req: NextRequest) {
  if (!authorized(req)) return Response.json({ error: 'Not authorized' }, { status: 401 })

  const body = chatInBody(await req.json().catch(() => null))
  if (!body) return Response.json({ error: 'Bad message' }, { status: 400 })

  try {
    return Response.json(await handleWaIncoming(body))
  } catch (err) {
    // A short line, not the raw error: a Prisma error carries the query and the customer's message.
    const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : null
    console.error('[chat-in] message not stored:', code ?? (err instanceof Error ? err.message : String(err)).slice(0, 200))
    return Response.json({ error: 'Could not store the message' }, { status: 500 })
  }
}
