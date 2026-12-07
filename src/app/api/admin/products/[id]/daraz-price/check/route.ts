import { NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { checkDarazPrice, type ListingReader } from '@/lib/daraz-price'
import { fetchItems } from '@/lib/daraz-price-rules.mjs'
import { darazGet } from '../../../../../../../../scripts/daraz/api.mjs'
import { getAccessToken } from '../../../../../../../../scripts/daraz/tokens.mjs'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

// The Daraz scripts talk to the database through pg's query(); this gives them the same over Prisma.
const db = {
  query: async (sql: string, params: unknown[] = []) => ({ rows: await prisma.$queryRawUnsafe<Record<string, string>[]>(sql, ...params) }),
}

// Reads the TrendWave listing, as push-price.mjs does. Read only: /product/item/get and nothing else.
const readListing: ListingReader = async itemIds => fetchItems(darazGet, itemIds, await getAccessToken(db, 'trendwave'))

// POST: Check now. Reads the product's live Daraz listing, stores its prices and applies the product's rule.
// Can change prices, so ADMIN only.
export async function POST(_req: NextRequest, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  try {
    const out = await checkDarazPrice(id, readListing)
    if ('error' in out) return Response.json({ error: out.error }, { status: out.status })
    if (out.applied) revalidatePath('/', 'layout')
    return Response.json({ ...out.state, applied: out.applied })
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
