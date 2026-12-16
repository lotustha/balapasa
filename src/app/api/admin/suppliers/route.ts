import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { getSupplierBoard } from '@/lib/admin-suppliers'

export async function GET(req: NextRequest) {
  // ?withStats=1: every supplier (inactive too) with productCount and lowStock[], as the
  // /admin/suppliers page shows them. MANAGER, like the page. Without it the response is unchanged.
  if (req.nextUrl.searchParams.get('withStats') === '1') {
    const guard = await requireRole('MANAGER')
    if ('error' in guard) return guard.error
    try {
      return Response.json({ suppliers: await getSupplierBoard() })
    } catch {
      return Response.json({ suppliers: [] })
    }
  }
  try {
    const suppliers = await prisma.supplier.findMany({
      where: { isActive: true }, orderBy: { name: 'asc' },
    })
    return Response.json({ suppliers })
  } catch {
    return Response.json({ suppliers: [] })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { name, contactName, email, phone, address, notes } = await req.json() as {
      name: string; contactName?: string; email?: string
      phone?: string; address?: string; notes?: string
    }
    if (!name?.trim()) return Response.json({ error: 'Name is required' }, { status: 400 })

    const supplier = await prisma.supplier.create({
      data: {
        name:        name.trim(),
        contactName: contactName?.trim() || null,
        email:       email?.trim()       || null,
        phone:       phone?.trim()       || null,
        address:     address?.trim()     || null,
        notes:       notes?.trim()       || null,
      },
    })
    return Response.json(supplier, { status: 201 })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}
