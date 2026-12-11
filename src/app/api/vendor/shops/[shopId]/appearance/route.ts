import { stat } from 'fs/promises'
import { revalidatePath } from 'next/cache'
import { join } from 'path'
import { requireVendor } from '@/lib/vendor/context'
import { getAppearance, saveAppearance } from '@/lib/vendor/queries'
import { body, notFound } from '@/lib/vendor/http'
import { getThemeSetting } from '@/lib/theme/server'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

/** Whether the storefront shoppers see (the published theme, never a draft) is the Marketplace layout. */
async function shellLive(): Promise<boolean> {
  return (await getThemeSetting()).published.shell === 'marketplace'
}

/** A shop upload's file is still in the uploads folder. The address has passed ownUpload, so it names one plain file. */
async function onDisk(url: string): Promise<boolean> {
  const name = url.slice(url.lastIndexOf('/') + 1)
  return stat(join(process.cwd(), 'uploads', 'images', name)).then(s => s.isFile(), () => false)
}

// GET: { name, slug, logo, banner, pageTemplate, accent, accentHex, canEdit, shellLive }.
export async function GET(_req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const found = await getAppearance(gate.access, shopId)
  return found ? Response.json({ ...found, shellLive: await shellLive() }) : notFound()
}

// PATCH any of { logo, banner, pageTemplate, accent, themePreset }: null removes a picture; a picture must be
// this shop's own upload and still on disk. This is the only writer of a shop's pictures. The store
// page is revalidated so the new look shows at once. A banned
// shop answers 403 with the ban sentence.
export async function PATCH(req: Request, ctx: Ctx) {
  const { shopId } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const saved = await saveAppearance(gate.access, shopId, await body(req), onDisk)
  if (!saved) return notFound()
  if ('error' in saved) return Response.json({ error: saved.error }, { status: saved.status ?? 400 })
  revalidatePath(`/shop/${saved.slug}`)
  return Response.json({ ...saved, shellLive: await shellLive() })
}
