import { prisma } from '@/lib/prisma'
import { settingValue } from '@/lib/setting-value'

/** Read a setting: DB first, then process.env fallback. Uses raw SQL so it works
 *  even if the Prisma generated client hasn't picked up the AppSetting model yet. */
export async function getSetting(key: string): Promise<string | null> {
  let saved: string | null = null
  try {
    const rows = await prisma.$queryRaw<{ value: string }[]>`
      SELECT value FROM app_settings WHERE key = ${key} LIMIT 1
    `
    saved = rows[0]?.value ?? null
  } catch (e) {
    console.warn('[getSetting] DB error for key', key, e instanceof Error ? e.message : e)
  }
  return settingValue(saved, process.env[key])
}

/** Several settings in one read, each resolved exactly as getSetting resolves it. */
export async function getSettings(keys: readonly string[]): Promise<Record<string, string | null>> {
  const saved = new Map<string, string>()
  try {
    const rows = await prisma.appSetting.findMany({ where: { key: { in: [...keys] } }, select: { key: true, value: true } })
    for (const r of rows) saved.set(r.key, r.value)
  } catch (e) {
    console.warn('[getSettings] DB error for keys', keys.join(', '), e instanceof Error ? e.message : e)
  }
  return Object.fromEntries(keys.map((k) => [k, settingValue(saved.get(k), process.env[k])]))
}

export async function setSetting(key: string, value: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (${key}, ${value}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = ${value}, updated_at = NOW()
  `
}

/** Several settings written together: all of them or none. */
export async function setSettings(entries: [string, string][]): Promise<void> {
  await prisma.$transaction(entries.map(([key, value]) => prisma.$executeRaw`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (${key}, ${value}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = ${value}, updated_at = NOW()
  `))
}

export function clearSettingsCache() {}
