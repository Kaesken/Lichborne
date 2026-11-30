// DaMaps Editor — the small bridge between the window and the main process.
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('api', {
  open: () => ipcRenderer.invoke('open'),
  importGenie: () => ipcRenderer.invoke('import'),
  save: (path: string | null, text: string, suggested: string) => ipcRenderer.invoke('save', { path, text, suggested }),
  saveGenie: (text: string, suggested: string) => ipcRenderer.invoke('save-genie', { text, suggested }) as Promise<string | null>,
  confirm: (msg: string, detail: string) => ipcRenderer.invoke('confirm', msg, detail),
  setDirty: (d: boolean) => ipcRenderer.send('dirty', d),
  setTitle: (t: string) => ipcRenderer.send('title', t),
  closeNow: () => ipcRenderer.send('close-now'),
  setLight: (on: boolean) => ipcRenderer.send('light', on),
  lichMap: () => ipcRenderer.invoke('lich-map'),
  setMenuCheck: (id: string, on: boolean) => ipcRenderer.send('menu-check', id, on),
  openPreview: () => ipcRenderer.send('open-preview'),
  sendPreview: (d: unknown) => ipcRenderer.invoke('pv-data', d),
  previewLight: (on: boolean) => ipcRenderer.send('pv-light', on),
  chooseLich: () => ipcRenderer.send('choose-lich'),
  onMenu: (fn: (action: string) => void) => ipcRenderer.on('menu', (_e, a: string) => fn(a)),
  getLatest: () => ipcRenderer.send('get-latest'),
  onStatus: (fn: (text: string) => void) => ipcRenderer.on('status', (_e, t: string) => fn(t)),
  onMapsUpdated: (fn: (u: { written: string[]; renamed: [string, string][] }) => void) => ipcRenderer.on('maps-updated', (_e, u) => fn(u)),
  reopen: (path: string) => ipcRenderer.invoke('reopen', path),
  mapIndex: () => ipcRenderer.invoke('map-index'),
  saveArt: (mapPath: string, file: string, png: ArrayBuffer) => ipcRenderer.invoke('save-art', { mapPath, file, png }),
  showArt: (mapPath: string) => ipcRenderer.invoke('show-art', mapPath),
})
