'use client'

import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { buildThemeCss } from '@/lib/theme/css'
import { awningFor } from '@/lib/theme/market'
import { withServerShell } from '@/lib/theme/active'
import { normalizeTheme, PRESETS, type ThemeConfig } from '@/lib/theme/presets'

const ThemeContext = createContext<ThemeConfig>(PRESETS.aurora)

/** The theme in force: its layout choices, palette and homepage order. */
export const useTheme = () => useContext(ThemeContext)

const GRID_COLUMNS = { spacious: 3, cozy: 4, dense: 6 } as const
export const gridColumns = (theme: ThemeConfig) => GRID_COLUMNS[theme.layout.grid]

/**
 * Applies the theme to the storefront. The server sends the theme it chose (the published one,
 * or the admin's draft in preview); when the page is shown inside the admin's Appearance
 * preview, the admin page posts the edited theme here and the page re-skins itself live,
 * without anything being saved. A posted theme never changes the layout (shell and the
 * Marketplace home order): those stay what the server rendered, so the page is never a mix of
 * the two layouts. `serverPreview` says whether the server drew this page as a draft preview.
 */
export default function ThemeProvider({ theme, serverPreview = false, children }: {
  theme: ThemeConfig
  serverPreview?: boolean
  children: React.ReactNode
}) {
  const [posted, setPosted] = useState<ThemeConfig | null>(null)

  useEffect(() => {
    if (window.parent === window) return
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin || e.data?.type !== 'theme-preview') return
      setPosted(normalizeTheme(e.data.theme))
    }
    window.addEventListener('message', onMessage)
    // What the frame was rendered with, so the editor can tell when it must reload it.
    window.parent.postMessage(
      { type: 'theme-preview-ready', shell: theme.shell, marketHome: theme.marketHome, preview: serverPreview },
      window.location.origin,
    )
    return () => window.removeEventListener('message', onMessage)
  }, [theme.shell, theme.marketHome, serverPreview])

  const active = useMemo(() => (posted ? withServerShell(posted, theme) : theme), [posted, theme])
  const css = useMemo(() => buildThemeCss(active), [active])
  const market = active.shell === 'marketplace'

  return (
    <ThemeContext.Provider value={active}>
      {/* The attribute is what scopes the theme to the storefront: see src/lib/theme/css.ts */}
      <style data-shop-theme={active.preset} dangerouslySetInnerHTML={{ __html: css }} />
      <div
        className="contents"
        data-theme={active.preset}
        data-grid={active.layout.grid}
        data-card={active.layout.card}
        data-header={active.layout.header}
        // The layout: src/app/market.css applies only under data-shell="marketplace".
        data-shell={active.shell}
        data-mk-awning={market ? awningFor(active.radius) : undefined}
      >
        {children}
      </div>
    </ThemeContext.Provider>
  )
}
