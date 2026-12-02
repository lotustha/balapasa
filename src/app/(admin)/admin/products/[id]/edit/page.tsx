import EditProduct, { type EditBlock } from '@/components/admin/EditProduct'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

// A MANAGER page. The block strip is read here, not from /api/products/[id] (which never carries
// blockedAt): every role sees the chip and the reason, and only an ADMIN gets the private note.
export default async function EditProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const role = (await getCurrentUser())?.role ?? ''
  const row = await prisma.product.findUnique({
    where: { id },
    select: { blockedAt: true, blocks: { where: { liftedAt: null }, orderBy: { createdAt: 'asc' }, take: 1, select: { id: true, reason: true, note: true, createdAt: true } } },
  })
  const active = row?.blocks[0]
  // A row blocked through its sku or Daraz item (a block on another row) has blockedAt and no block of its own.
  const block: EditBlock | null = row?.blockedAt ? {
    blockId: active?.id ?? null,
    reason: active?.reason ?? null,
    since: (active?.createdAt ?? row.blockedAt).toISOString(),
    note: role === 'ADMIN' ? active?.note ?? null : null,
  } : null
  return <EditProduct id={id} role={role} block={block} />
}
