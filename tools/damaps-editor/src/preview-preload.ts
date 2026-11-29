// DaMaps Editor — the preview window's bridge. Lichborne's Da'Maps view reads
// its maps through window.api.daMaps*; here those answer with the map open in
// the editor (sent by the editor to main), so the view needs no change.

import { contextBridge, ipcRenderer } from 'electron'

// The view shows "Updating…" until a 'done' progress event, which Lichborne's
// download sends; the preview's refresh sends it here.
const progress = new Set<(p: { phase: string }) => void>()

contextBridge.exposeInMainWorld('api', {
  daMapsStatus: () => ipcRenderer.invoke('pv-status'),
  daMapsRead: () => ipcRenderer.invoke('pv-read'),
  daMapsArt: (file: string) => ipcRenderer.invoke('pv-art', file),
  // the view's Update button: ask the editor for the map as it is now
  daMapsInstall: async () => {
    try { return await ipcRenderer.invoke('pv-refresh') }
    finally { progress.forEach(f => f({ phase: 'done' })) }
  },
  onDaMapsProgress: (fn: (p: { phase: string }) => void) => { progress.add(fn); return () => { progress.delete(fn) } },
  onDaMapsUpdated: (cb: (s: unknown) => void) => {
    const h = (_e: unknown, s: unknown) => cb(s)
    ipcRenderer.on('pv-updated', h)
    return () => ipcRenderer.removeListener('pv-updated', h)
  },
})
contextBridge.exposeInMainWorld('preview', {
  lichMap: () => ipcRenderer.invoke('lich-map'),
  previewInfo: () => ipcRenderer.invoke('pv-info'),
  onPreviewInfo: (fn: (i: unknown) => void) => { ipcRenderer.on('pv-info', (_e, i) => fn(i)) },
})
