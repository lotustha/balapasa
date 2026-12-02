import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { BLACKLIST_PAGE_SIZE, PRODUCT_REASONS, SHOP_REASONS } from '@/lib/catalog/blacklist'
import { listBlacklist } from '@/lib/catalog/blacklist-store'

export const dynamic = 'force-dynamic'

const TABS = ['products', 'shops', 'sellers', 'identities'] as const
const STATES = ['active', 'lifted', 'review'] as const
type Tab = typeof TABS[number]
type State = typeof STATES[number]

// GET ?tab=products|shops|sellers|identities &state=active|lifted|review &q &reason &page
//   → { rows, total, pageSize: 50, people: { profileId: name } }
// One page of the blacklist page. Newest first; "review" lists open review requests oldest first.
// For admins only: the rows carry the private note.
export async function GET(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const sp = new URL(req.url).searchParams

  const tab = (sp.get('tab') ?? 'products') as Tab
  if (!TABS.includes(tab)) return Response.json({ error: 'Choose products, shops, sellers or identities.' }, { status: 400 })
  const state = (sp.get('state') ?? 'active') as State
  if (!STATES.includes(state)) return Response.json({ error: 'Choose active, lifted or review asked.' }, { status: 400 })

  const reason = sp.get('reason')?.trim() || null
  if (reason) {
    const known = tab === 'products' ? Object.hasOwn(PRODUCT_REASONS, reason) : tab !== 'identities' && Object.hasOwn(SHOP_REASONS, reason)
    if (!known) return Response.json({ error: 'Choose a reason from the list.' }, { status: 400 })
  }
  const pageRaw = Number(sp.get('page') ?? '1')
  const page = Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1
  const search = (sp.get('q') ?? '').slice(0, 200)

  const { rows, total } = await listBlacklist({ tab, state, search, reason, page })
  // Who placed, lifted and answered each entry, by name: the rows hold profile ids.
  const ids = new Set<string>()
  for (const r of rows as Record<string, unknown>[]) {
    for (const k of ['createdBy', 'liftedBy', 'reviewAnsweredBy']) if (typeof r[k] === 'string') ids.add(r[k] as string)
  }
  const profiles = ids.size ? await prisma.profile.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true, email: true } }) : []
  const people = Object.fromEntries(profiles.map(p => [p.id, p.name || p.email]))
  return Response.json({ rows, total, pageSize: BLACKLIST_PAGE_SIZE, people })
}
