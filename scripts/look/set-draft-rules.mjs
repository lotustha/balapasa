/**
 * The pure parts of set-draft.mjs: which theme to write, what to keep as the original, and how
 * to put it back. The setting is the THEME_JSON row of app_settings, a JSON text
 * { published, draft } that the app reads through parseThemeSetting (src/lib/theme/presets.ts).
 *
 * Pure, no imports.
 */

/** The six presets of src/lib/theme/presets.ts (a test holds this list to that file). */
export const PRESET_NAMES = ['aurora', 'bazaar', 'atelier', 'midnight', 'bloom', 'bolt']
export const SHELLS = ['classic', 'marketplace']

/**
 * The theme to write: the preset, in that shell. normalizeTheme fills every other field from the
 * preset when the app reads it. An unknown name is refused here, because normalizeTheme would
 * quietly read it as Aurora and a picture labelled "bolt" would be Aurora.
 */
export function themeFor({ preset, shell }) {
  if (!PRESET_NAMES.includes(preset)) throw new Error(`unknown preset "${preset}": one of ${PRESET_NAMES.join(', ')}`)
  if (!SHELLS.includes(shell)) throw new Error(`unknown shell "${shell}": one of ${SHELLS.join(', ')}`)
  return { preset, shell }
}

/**
 * What to keep as the original before the first write: → { existed, value } to save, or null
 * when a copy is already kept (it is the real original and is never written over).
 * `row` is the THEME_JSON row as it is now ({ value }) or null when there is none.
 */
export function originalToKeep({ kept, row }) {
  if (kept) return null
  return row ? { existed: true, value: row.value } : { existed: false, value: null }
}

function parsed(current) {
  if (!current) return {}
  try { return JSON.parse(current) ?? {} } catch { return {} }
}

/**
 * The new THEME_JSON text for one form of the tool:
 *   publish  the theme published, no draft
 *   draft    the theme as the draft, the published theme left as it was
 *   clear    no draft, everything else left as it was
 */
export function nextSetting({ current, form, theme }) {
  const now = parsed(current)
  if (form === 'publish') return JSON.stringify({ published: theme, draft: null })
  if (form === 'draft') return JSON.stringify({ ...now, published: now.published ?? null, draft: theme })
  if (form === 'clear') return JSON.stringify({ ...now, published: now.published ?? null, draft: null })
  throw new Error(`unknown form ${form}`)
}

const named = value => {
  const published = parsed(value).published ?? {}
  const preset = PRESET_NAMES.includes(published.preset) ? published.preset : 'aurora'
  const shell = published.shell === 'marketplace' ? 'marketplace' : 'classic'
  return { preset, shell }
}

/**
 * How --restore puts things back: → { action: 'write' | 'delete' | 'none', value?, message }.
 * `saved` is the kept original ({ existed, value }) or null when nothing was kept; `current` is
 * the row's text now, or null. A kept original is written back byte for byte (with the admin's
 * own draft, if it had one). With nothing kept, only a draft is cleared.
 */
export function restorePlan({ saved, current }) {
  if (saved) {
    if (!saved.existed) {
      const { preset, shell } = named(null)
      return { action: 'delete', message: `restored: no saved theme (${preset}), shell ${shell}` }
    }
    const { preset, shell } = named(saved.value)
    return { action: 'write', value: saved.value, message: `restored: ${preset}, shell ${shell}` }
  }
  if (current && parsed(current).draft) return { action: 'write', value: nextSetting({ current, form: 'clear' }), message: 'nothing to restore' }
  return { action: 'none', message: 'nothing to restore' }
}
