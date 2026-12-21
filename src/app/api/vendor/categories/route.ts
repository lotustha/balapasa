import { prisma } from '@/lib/prisma'
import { requireVendor } from '@/lib/vendor/context'

export const dynamic = 'force-dynamic'

// GET /api/vendor/categories → [{ id, name, parentId }]: every category, for the seller's product editor.
// The categories table has no parent column, so the list is flat and every parentId is null.
export async function GET() {
  const gate = await requireVendor('catalog.view')
  if ('error' in gate) return gate.error
  const rows = await prisma.category.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
  return Response.json(rows.map(c => ({ id: c.id, name: c.name, parentId: null })))
}
