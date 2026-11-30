import { NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { draftMode } from 'next/headers'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { normalizeTheme, parseThemeSetting, THEME_SETTING_KEY, type ThemeSetting } from '@/lib/theme/presets'
import { publishDecision } from '@/lib/theme/active'

async function load(): Promise<ThemeSetting> {
  const rows = await prisma.appSetting.findMany({ where: { key: { in: [THEME_SETTING_KEY, 'STORE_THEME'] } } })
  const map = Object.fromEntries(rows.map(r => [r.key, r.value]))
  return parseThemeSetting(map[THEME_SETTING_KEY], map.STORE_THEME)
}

async function save(setting: ThemeSetting) {
  const value = JSON.stringify(setting)
  await prisma.appSetting.upsert({
    where:  { key: THEME_SETTING_KEY },
    update: { value },
    create: { key: THEME_SETTING_KEY, value },
  })
}

// GET /api/admin/theme: the published theme and the admin's unpublished draft.
export async function GET() {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  return Response.json(await load())
}

// POST /api/admin/theme { action: 'draft' | 'publish' | 'discard', theme?, confirmShell?, keepShell? }
//   draft:   remembers work in progress. Shoppers see no change.
//   publish: makes `theme` the live storefront look and clears the draft. If it would change the
//            storefront layout (shell), it is refused with 409 { error: 'LAYOUT_CHANGE', from, to }
//            unless confirmShell names the new shell; keepShell: true publishes everything else
//            and keeps the layout choice as the draft. Turns the draft preview off.
//   discard: throws the draft away and turns the draft preview off.
export async function POST(req: NextRequest) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error

  const body = await req.json().catch(() => ({})) as { action?: string; theme?: unknown; confirmShell?: unknown; keepShell?: unknown }
  const current = await load()

  if (body.action === 'draft') {
    if (!body.theme) return Response.json({ error: 'No theme given' }, { status: 400 })
    const next = { published: current.published, draft: normalizeTheme(body.theme) }
    await save(next)
    return Response.json(next)
  }
  if (body.action === 'publish') {
    if (!body.theme) return Response.json({ error: 'No theme given' }, { status: 400 })
    // A change of storefront layout is its own confirmed step, judged against what is stored.
    const decision = publishDecision({
      current, edited: normalizeTheme(body.theme), confirmShell: body.confirmShell, keepShell: body.keepShell,
    })
    if (!decision.ok) {
      return Response.json({ error: decision.error, from: decision.from, to: decision.to }, { status: 409 })
    }
    await save(decision.next)
    // Every storefront page is built with the theme, so all of them are rebuilt.
    revalidatePath('/', 'layout')
    // What is live is what the admin now sees: no preview left on to mistake for it.
    const preview = await draftMode()
    preview.disable()
    return Response.json(decision.next)
  }
  if (body.action === 'discard') {
    const next = { published: current.published, draft: null }
    await save(next)
    const preview = await draftMode()
    preview.disable()
    return Response.json(next)
  }
  return Response.json({ error: 'Unknown action' }, { status: 400 })
}
