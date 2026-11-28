// useThemeIsLight — whether a theme colour (by default the map's background)
// is light, kept current as the theme changes.
//
// Asked of the browser (a hidden probe coloured with the variable), so a
// `var()` or `color-mix()` theme value resolves exactly as it paints. Themes
// are written onto <html>'s style (themes.ts applyTheme), so a MutationObserver
// on that attribute sees every theme change in this window; another window's
// change arrives as a `storage` event. Re-checks are batched to one per frame.

import { useEffect, useState } from 'react'
import { isLightComputedColor } from '../textStyles'

export function themeColorIsLight(cssVar: string): boolean {
  const probe = document.createElement('span')
  probe.style.cssText = `position:absolute;visibility:hidden;color:var(${cssVar})`
  document.body.appendChild(probe)
  const css = getComputedStyle(probe).color
  probe.remove()
  return isLightComputedColor(css) === true
}

export function useThemeIsLight(cssVar = '--map-bg'): boolean {
  const [light, setLight] = useState(() => themeColorIsLight(cssVar))
  useEffect(() => {
    let raf = 0
    const check = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => setLight(themeColorIsLight(cssVar))) }
    const mo = new MutationObserver(check)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] })
    window.addEventListener('storage', check)
    check()
    return () => { mo.disconnect(); window.removeEventListener('storage', check); cancelAnimationFrame(raf) }
  }, [cssVar])
  return light
}
