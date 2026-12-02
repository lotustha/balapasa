import { requireVendor } from '@/lib/vendor/context'
import { forbidden, notFound } from '@/lib/vendor/http'
import { listTopUps, submitTopUp } from '@/lib/vendor/credit'
import { MAX_PROOF_BYTES, proofRefusal } from '@/lib/vendor/topup-rules'

export const dynamic = 'force-dynamic'

// GET: this vendor's top-up requests and their status. Owners only.
export async function GET() {
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  if (gate.access.isPlatform) return notFound()
  if (!gate.access.can('credit.topup')) return forbidden()
  const rows = await listTopUps(gate.access)
  return rows ? Response.json({ topUps: rows }) : notFound()
}

// POST multipart: method, amount, reference, proof (a JPEG, PNG, WebP or PDF of 5 MB at most).
// The slip is stored privately (never under /uploads) and the admin is mailed the amount.
export async function POST(req: Request) {
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const { access } = gate
  if (access.isPlatform) return notFound()
  if (!access.can('credit.topup')) return forbidden()
  const form = await req.formData().catch(() => null)
  if (!form) return Response.json({ error: 'Send the top-up form.' }, { status: 400 })
  const proof = form.get('proof')
  const file = proof && typeof proof === 'object' && 'arrayBuffer' in proof ? proof as File : null
  // The size and type are checked before the bytes are read.
  const problem = proofRefusal(file ? { size: file.size, type: file.type } : null)
  if (problem || !file || file.size > MAX_PROOF_BYTES) return Response.json({ error: problem ?? 'Attach a photo or PDF of the payment slip.' }, { status: 400 })
  const input = { method: form.get('method'), amount: form.get('amount'), reference: form.get('reference') }
  const result = await submitTopUp(access, input, { bytes: Buffer.from(await file.arrayBuffer()), type: file.type })
  if (!result) return notFound()
  if ('error' in result) return Response.json({ error: result.error }, { status: 400 })
  return Response.json(result, { status: 201 })
}
