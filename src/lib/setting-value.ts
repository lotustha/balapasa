// Pure: which value a setting has, from its saved row and the environment. No imports, so it runs
// under node --test; getSetting and getSettings (appSettings.ts) both use it.

/** The saved value unless empty, a "your-" placeholder or a masked "••" value; then the environment's. */
export function settingValue(saved: string | null | undefined, env: string | undefined): string | null {
  const dbVal = saved?.trim() ?? ''
  if (dbVal && !dbVal.startsWith('your-') && !dbVal.startsWith('••')) return dbVal
  const envVal = (env ?? '').trim()
  if (envVal && !envVal.startsWith('your-')) return envVal
  return null
}
