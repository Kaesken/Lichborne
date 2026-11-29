// DaMaps Editor — Preview: the map being edited, shown by Lichborne's own
// Da'Maps view (DaMapsView.tsx, bundled in unchanged), in Lichborne's default
// dark theme or its light one. Look only: there's no character, so nothing walks.
//
// The view asks the app for five things (window.api.daMaps*); preview-preload.ts
// answers them with the editor's map instead of the downloaded maps. Lichborne
// opens Da'Maps where your character is, so the preview gives it a matched room
// on the editor's floor for a moment, then takes it away once the map is drawn.

import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import DaMapsView from '../../../src/renderer/components/panels/DaMapsView'
import { THEMES, applyTheme } from '../../../src/renderer/themes'
import type { LichRoom } from '../../../src/renderer/components/panels/mapTypes'
import '../../../src/renderer/styles/global.css'
import '../../../src/renderer/styles/ui.css'
import '../../../src/renderer/styles/map-panel.css'
import './preview.css'

interface PreviewApi {
  lichMap(): Promise<{ file: string; text: string } | { missing: 'lich' | 'map'; looked: string[] }>
  previewInfo(): Promise<{ light: boolean; anchor: number | null; name: string } | null>
  onPreviewInfo(fn: (i: { light: boolean; anchor: number | null; name: string }) => void): void
}
const papi = (window as unknown as { preview: PreviewApi }).preview

function Preview() {
  const [lichDb, setLichDb] = useState<Map<number, LichRoom> | null>(null)
  const [note, setNote] = useState('Reading Lich\'s map…')
  const [info, setInfo] = useState<{ light: boolean; anchor: number | null; name: string } | null>(null)
  // the matched room the view opens on; cleared once the map is on screen
  const [anchor, setAnchor] = useState<LichRoom | undefined>(undefined)

  useEffect(() => {
    papi.lichMap().then(r => {
      if (!('text' in r)) { setNote('Lich\'s map wasn\'t found, so the preview can\'t match rooms the way Lichborne does. In the editor, use File → Choose Lich folder…'); return }
      const db = new Map<number, LichRoom>()
      for (const x of JSON.parse(r.text) as LichRoom[]) if (typeof x?.id === 'number') db.set(x.id, x)
      setLichDb(db)
    }, () => setNote('Lich\'s map couldn\'t be read.'))
    papi.previewInfo().then(i => { if (i) setInfo(i) })
    papi.onPreviewInfo(i => setInfo(i))
  }, [])

  // Lichborne's theme: its default dark one, or its light one with the editor's light background
  useEffect(() => {
    const t = THEMES.find(x => x.id === (info?.light ? 'classic-light' : 'classic'))
    if (t) applyTheme(t, { persist: false })
    document.title = `Preview: ${info?.name ?? 'map'} (as Lichborne shows it, ${info?.light ? 'light' : 'dark'} theme)`
  }, [info?.light, info?.name])

  // A map with no room matched to Lich (a new area, often) can't be opened that
  // way: open it the way a player would, Global → its province → its map.
  useEffect(() => {
    if (!lichDb || !info || info.anchor != null) return
    let stop = false
    const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
    const click = (el: Element | null | undefined) => { el?.dispatchEvent(new MouseEvent('click', { bubbles: true })); return !!el }
    const pointer = (sel: string) => [...document.querySelectorAll<SVGElement>(sel)].find(e => e.style.cursor === 'pointer')
    ;(async () => {
      for (let i = 0; i < 100 && !stop; i++) {
        const global = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Global')
        if (global) { click(global); break }
        await wait(100)
      }
      for (let i = 0; i < 30 && !stop; i++) {
        await wait(100)
        if (click(pointer('svg g')) || click([...document.querySelectorAll('button')].find(b => /^Elsewhere/.test(b.textContent?.trim() ?? '')))) break
      }
      for (let i = 0; i < 30 && !stop; i++) { await wait(100); if (click(pointer('svg rect'))) break }
    })()
    return () => { stop = true }
  }, [lichDb, info])

  // open on the editor's map: point the view at a matched room until the map is drawn
  useEffect(() => {
    if (!lichDb || info?.anchor == null) return
    const room = lichDb.get(info.anchor)
    if (!room) return
    setAnchor(room)
    let tries = 0
    const t = setInterval(() => {
      // the map's own squares are on screen (or give up after 15 seconds)
      if (document.querySelectorAll('svg rect').length > 3 || ++tries > 150) { clearInterval(t); setTimeout(() => setAnchor(undefined), 300) }
    }, 100)
    return () => clearInterval(t)
  }, [lichDb, info])

  if (!lichDb) return <div className="pv-note">{note}</div>
  return (
    <div className="pv">
      <div className="pv-bar">
        Preview: how <b>{info?.name || 'this map'}</b> looks in Lichborne ({info?.light ? 'light' : 'dark'} theme). Look only: nothing here walks.
        {' '}Click <b>Update</b> after changing the map in the editor.
      </div>
      <div className="pv-map">
        <DaMapsView lichDb={lichDb} currentRoom={anchor} character="(preview)" roomTitle="" onSendCommand={() => {}} />
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Preview />)
