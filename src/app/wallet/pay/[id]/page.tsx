import { notFound } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import { esewaFormData, getEsewaPaymentUrl } from '@/lib/payment'
import EsewaAutoSubmit from './EsewaAutoSubmit'

export const dynamic = 'force-dynamic'

// Sends the browser on to the gateway for a pending wallet top-up, so the app can open one link
// in the browser. The id is an unguessable cuid and the page only starts paying for an existing
// top-up of its own fixed amount; crediting happens on /checkout/verify after the gateway confirms.
export default async function WalletPayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const topUp = await prisma.walletTopUp.findUnique({ where: { id } })
  if (!topUp || topUp.status !== 'PENDING' || Date.now() - topUp.createdAt.getTime() > 3_600_000) notFound()
  // Khalti hands back its own payment link when the top-up starts; only eSewa needs a form.
  if (topUp.method !== 'ESEWA') notFound()
  const [fields, action] = await Promise.all([esewaFormData(topUp.id, topUp.amount, 0, 'wallet'), getEsewaPaymentUrl()])
  return <EsewaAutoSubmit action={action} fields={fields} amount={topUp.amount} />
}
