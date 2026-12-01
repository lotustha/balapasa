import { THEME_SETTING_KEY, type Shell, type ThemeConfig, type ThemeSetting } from './presets'

/**
 * The keys of a body posted to the generic settings writer (/api/admin/settings) that it must
 * refuse: the stored theme changes only through /api/admin/theme, where publishDecision guards a
 * change of layout. The legacy STORE_THEME accent is not one of them: the Settings page sends it
 * with every Store tab save, and it can never change the layout.
 */
export function themeKeysIn(body: unknown): string[] {
  if (!body || typeof body !== 'object') return []
  return [THEME_SETTING_KEY].filter(k => k in body)
}

/**
 * The theme a request is drawn with. The draft, and the preview band, only for an admin whose
 * browser is in Draft Mode and who has a draft saved; everyone else gets the published theme.
 */
export function chooseTheme(v: { setting: ThemeSetting; draftMode: boolean; role: string | null | undefined }): { theme: ThemeConfig; preview: boolean } {
  if (v.draftMode && v.role === 'ADMIN' && v.setting.draft) return { theme: v.setting.draft, preview: true }
  return { theme: v.setting.published, preview: false }
}

/** The parts of a theme that choose the page's layout, which only the server decides. */
const layoutOf = (t: ThemeConfig) => ({ shell: t.shell, marketHome: t.marketHome, marketHomeKnown: t.marketHomeKnown })

/**
 * What a publish may do. A change of layout is its own confirmed step: without `confirmShell`
 * naming the new shell (or `keepShell: true`, which publishes the rest and keeps the layout
 * choice as the draft) a publish that would change the shell is refused. `current` is what is
 * stored, never what the browser says is published; `edited` is what `normalizeTheme` returned.
 */
export function publishDecision(v: { current: ThemeSetting; edited: ThemeConfig; confirmShell?: unknown; keepShell?: unknown }):
  | { ok: true; next: ThemeSetting }
  | { ok: false; error: 'LAYOUT_CHANGE'; from: Shell; to: Shell } {
  const from = v.current.published.shell
  const to = v.edited.shell
  if (from === to || v.confirmShell === to) return { ok: true, next: { published: v.edited, draft: null } }
  if (v.keepShell === true) {
    return { ok: true, next: { published: { ...v.edited, ...layoutOf(v.current.published) }, draft: v.edited } }
  }
  return { ok: false, error: 'LAYOUT_CHANGE', from, to }
}

/** A theme posted by the editor may re-skin the page but never change its layout. */
export function withServerShell(posted: ThemeConfig, server: ThemeConfig): ThemeConfig {
  return { ...posted, ...layoutOf(server) }
}
