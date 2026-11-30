import 'server-only'
import { cache } from 'react'
import { draftMode } from 'next/headers'
import { prisma } from '@/lib/prisma'
import { getCurrentUser } from '@/lib/auth'
import { parseThemeSetting, THEME_SETTING_KEY, type ThemeConfig, type ThemeSetting } from './presets'
import { chooseTheme } from './active'

/** The saved theme: what shoppers see (`published`) and what the admin is editing (`draft`). */
export const getThemeSetting = cache(async (): Promise<ThemeSetting> => {
  try {
    const rows = await prisma.appSetting.findMany({ where: { key: { in: [THEME_SETTING_KEY, 'STORE_THEME'] } } })
    const map = Object.fromEntries(rows.map(r => [r.key, r.value]))
    return parseThemeSetting(map[THEME_SETTING_KEY], map.STORE_THEME)
  } catch {
    return parseThemeSetting(null)
  }
})

/**
 * The theme this request is drawn with, and whether it is the admin's draft preview. Without
 * Draft Mode (every shopper, every cached page) it is the published theme and nothing about the
 * visitor is read. Only when the request carries Next's signed Draft Mode cookie is the login
 * read, and only an admin with a saved draft gets the draft (see chooseTheme).
 */
export const getActiveTheme = cache(async (): Promise<{ theme: ThemeConfig; preview: boolean }> => {
  const [setting, draft] = await Promise.all([getThemeSetting(), draftMode()])
  if (!draft.isEnabled) return chooseTheme({ setting, draftMode: false, role: null })
  const user = await getCurrentUser()
  return chooseTheme({ setting, draftMode: true, role: user?.role })
})
