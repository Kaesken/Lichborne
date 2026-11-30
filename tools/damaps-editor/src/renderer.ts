// DaMaps Editor — the editing window.
//
// Draws one floor of a .damap map as an SVG (8×8 squares centred on their
// position, lines for exits, place names) and edits it with four tools:
// Select/move, Room, Link and Label. The panel on the right edits whatever is
// selected (the map itself when nothing is). Every change goes through
// `change()` so it can be undone, and marks the map unsaved.
//
// The file format and its rules live in tools/damaps/damapFormat.ts, shared
// with the Da'Maps build, so what this saves is exactly what the build reads.
//
// Pictures: links can carry a surface (road, dirt path, bridge, river) and rooms
// can be marked as a building. paint.ts turns those into the floor's picture,
// shown live under the rooms (🖼 Picture) and saved as a PNG by Make picture.

import {
  type DaMapFile, type DaMapRoom, type DaMapExit,
  type DaMapArt, type DaMapMaterial,
  EXIT_KINDS, SURFACES, emptyDamap, parseDamap, stringifyDamap, checkDamap, checkDamapIssues, damapToZone, zoneToDamap, oppositeExit, directionBetween, artStamp,
  LIGHT_PICTURE_FILTER,
} from '../../damaps/damapFormat'
import { classifyMove, isIndoor } from '../../../src/renderer/components/panels/damaps/daMapsData'
import { matchGenieToLich } from '../../../src/renderer/components/panels/damaps/build/genieMatch'
import { lichTitle, type LichRoom } from '../../../src/renderer/components/panels/mapTypes'
import { type Brushes, loadBrushes, paintFloor, floorHasArt, floorBounds, floorHasPaths, floorHasRoofs } from './paint'
import { MATERIALS, MATERIAL_PX, materialInfo } from './materials'
import { readGenieXml } from '../../damaps/readGenieXml'
import { damapToGenieXml } from './genieXml'

interface Api {
  open(): Promise<{ path: string; text: string } | null>
  importGenie(): Promise<{ name: string; text: string } | null>
  save(path: string | null, text: string, suggested: string): Promise<string | null>
  saveGenie(text: string, suggested: string): Promise<string | null>
  confirm(msg: string, detail: string): Promise<number>
  setDirty(d: boolean): void
  setTitle(t: string): void
  closeNow(): void
  onMenu(fn: (action: string) => void): void
  setLight(on: boolean): void
  setMenuCheck(id: string, on: boolean): void
  lichMap(): Promise<{ file: string; text: string } | { missing: 'lich' | 'map'; looked: string[] }>
  chooseLich(): void
  openPreview(): void
  previewLight(on: boolean): void
  sendPreview(d: { text: string; pictures: { file: string; bytes: ArrayBuffer }[]; mapPath: string | null; light: boolean; anchor: number | null; name: string }): Promise<boolean>
  getLatest(): void
  onStatus(fn: (text: string) => void): void
  onMapsUpdated(fn: (u: { written: string[]; renamed: [string, string][] }) => void): void
  reopen(path: string): Promise<string | null>
  mapIndex(): Promise<MapEntry[]>
  saveArt(mapPath: string, file: string, png: ArrayBuffer): Promise<string>
  showArt(mapPath: string): Promise<string>
}
interface MapEntry { path: string; name: string; links: string[] }
const api = (window as unknown as { api: Api }).api

// Room colours the map community uses (same list as Lichborne's map legend).
const COLORS: [string, string][] = [
  ['#FF00FF', 'Transport (portal, ferry…)'], ['#00FF00', 'Interesting room'], ['#FF8000', 'Guildleader'],
  ['#00BF80', 'Auto-healer'], ['#FF0000', 'Shop'], ['#FFFF00', 'Stat training'], ['#0000FF', 'Water (swimming)'],
  ['#000080', 'Underwater (drowning)'], ['#FFBF00', 'Obstacle (roundtime)'], ['#993300', 'Mining'],
  ['#008000', 'Lumberjacking'], ['#C2B280', 'Ranger trailhead'], ['#00FFFF', 'Player housing'],
  ['#A6A3D9', 'Shrine (pilgrim badge)'], ['#400040', 'Depart room'], ['#800080', 'Favor altar'],
]
const HALF = 4          // a square is 8×8 map units
const SVGNS = 'http://www.w3.org/2000/svg'

// ── State ───────────────────────────────────────────────────────────────────

type Tool = 'select' | 'room' | 'link' | 'label'
let map: DaMapFile = emptyDamap()
let filePath: string | null = null
let dirty = false
let tool: Tool = 'select'
let floor = 0
const extraFloors = new Set<number>()
let selRooms = new Set<number>()
let selLabel: number | null = null
/** place names selected along with rooms (box-select or Shift-click): they move, nudge and delete with them */
let selLabels = new Set<number>()
/** the placed material that's selected (an index into map.materials) */
let selMat: number | null = null
/** a material copied with Ctrl+C: pasted (Ctrl+V) at the pointer with the same size and turn, on any floor or map */
let copiedMat: DaMapMaterial | null = null
/** a material picked in the Materials panel, waiting for a click on the map */
let placing: string | null = null
let past: string[] = []
let future: string[] = []
const view = { tx: 0, ty: 0, s: 3 }
let byId = new Map<number, DaMapRoom>()
/** What new links are drawn as ('' = a plain link). */
let linkSurface = ''
// The maps in the map folder, for "Attach to Map": shown by name. What's saved is
// the map's hidden link key (its `file` field, e.g. Map1_Crossing.xml, a name kept
// from the Genie maps these came from): the editor never shows it, and gives a
// new map a unique one when it's first saved.
let mapIndex: MapEntry[] = []
const mapForLink = (link: string) => mapIndex.find(m => m.links.some(l => l.toLowerCase() === link.toLowerCase()))
const doorwayName = (link: string) => mapForLink(link)?.name ?? link
async function refreshMapIndex() {
  try { mapIndex = (await api.mapIndex()).sort((a, b) => a.name.localeCompare(b.name)) } catch { mapIndex = [] }
}

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as unknown as T
const svg = $<SVGSVGElement>('#canvas')
const gView = $<SVGGElement>('#view')
const foPaths = $<SVGForeignObjectElement>('#fo-paths'), cvPaths = $<HTMLCanvasElement>('#cv-paths')
const foRoofs = $<SVGForeignObjectElement>('#fo-roofs'), cvRoofs = $<HTMLCanvasElement>('#cv-roofs')
const gLines = $<SVGGElement>('#layer-lines')
const gRooms = $<SVGGElement>('#layer-rooms')
const gLabels = $<SVGGElement>('#layer-labels')
const gMats = $<SVGGElement>('#layer-mats')
const gMatImg = { under: $<SVGGElement>('#layer-mat-under'), trees: $<SVGGElement>('#layer-mat-trees'), over: $<SVGGElement>('#layer-mat-over') }
const gMatSel = $<SVGGElement>('#layer-mat-sel')
const gUi = $<SVGGElement>('#layer-ui')
const props = $('#props')
const status = $('#status')

// ── Undo / dirty ────────────────────────────────────────────────────────────

const snapshot = () => JSON.stringify(map)
function pushUndo(before: string) {
  past.push(before)
  if (past.length > 300) past.shift()
  future = []
  updateButtons()
}
/** Make a change that can be undone. */
function change(fn: () => void, opts: { props?: boolean } = {}) {
  const before = snapshot()
  fn()
  if (snapshot() === before) return
  pushUndo(before)
  markDirty()
  render()
  if (opts.props !== false) renderProps()
}
function markDirty(d = true) {
  dirty = d
  api.setDirty(d)
  updateTitle()
}
function updateTitle() {
  const f = filePath ? filePath.split(/[\\/]/).pop() : 'not saved yet'
  api.setTitle(`${dirty ? '● ' : ''}${map.name || 'Untitled'} (${f}) — DaMaps Editor`)
}
function restore(json: string) {
  map = JSON.parse(json)
  const ids = new Set(map.rooms.map(r => r.id))
  selRooms = new Set([...selRooms].filter(id => ids.has(id)))
  if (selLabel != null && selLabel >= map.labels.length) selLabel = null
  selLabels = new Set([...selLabels].filter(i => i < map.labels.length))
  if (selMat != null && selMat >= (map.materials?.length ?? 0)) selMat = null
  markDirty()
  render(); renderProps()
}
function undo() { const p = past.pop(); if (p == null) return; future.push(snapshot()); restore(p); updateButtons() }
function redo() { const f = future.pop(); if (f == null) return; past.push(snapshot()); restore(f); updateButtons() }
function updateButtons() {
  ($('#undo') as HTMLButtonElement).disabled = !past.length;
  ($('#redo') as HTMLButtonElement).disabled = !future.length
}

// ── Geometry helpers ────────────────────────────────────────────────────────

function toWorld(clientX: number, clientY: number) {
  const r = svg.getBoundingClientRect()
  return { x: (clientX - r.left - view.tx) / view.s, y: (clientY - r.top - view.ty) / view.s }
}
const snapStep = () => Number(($('#snap') as HTMLSelectElement).value) || 0
// the snap grid (5 to start with) is remembered between runs
{
  const sel = $('#snap') as HTMLSelectElement
  const saved = localStorage.getItem('damaps-editor.snap')
  if (saved !== null && [...sel.options].some(o => o.value === saved)) sel.value = saved
  sel.addEventListener('change', () => localStorage.setItem('damaps-editor.snap', sel.value))
}
const snap = (v: number, free = false) => { const s = snapStep(); return free || !s ? Math.round(v) : Math.round(v / s) * s }
function applyView() {
  gView.setAttribute('transform', `translate(${view.tx} ${view.ty}) scale(${view.s})`)
  // the picture is painted for what's on screen at this zoom: paint it again once the view settles
  scheduleArt(140)
}
const nextId = () => map.rooms.reduce((m, r) => Math.max(m, r.id), 0) + 1

/** After a floor change: keep the view if any of the new floor is on screen; otherwise slide
 *  (same zoom) so the floor is centred. Floors share coordinates, so a floor drawn over the
 *  one you were on stays put instead of jumping about. */
function bringFloorIntoView() {
  const xs: number[] = [], ys: number[] = []
  for (const r of map.rooms) if (r.z === floor) { xs.push(r.x); ys.push(r.y) }
  for (const l of map.labels) if (l.z === floor) { xs.push(l.x); ys.push(l.y) }
  for (const t of map.materials ?? []) if (t.z === floor) { xs.push(t.x); ys.push(t.y) }
  const rect = svg.getBoundingClientRect()
  if (!xs.length || !rect.width) return
  const x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys)
  const sx1 = x1 * view.s + view.tx, sx2 = x2 * view.s + view.tx, sy1 = y1 * view.s + view.ty, sy2 = y2 * view.s + view.ty
  if (sx2 >= 0 && sx1 <= rect.width && sy2 >= 0 && sy1 <= rect.height) return
  view.tx = rect.width / 2 - ((x1 + x2) / 2) * view.s
  view.ty = rect.height / 2 - ((y1 + y2) / 2) * view.s
  applyView()
}

function fit() {
  const rooms = map.rooms.filter(r => r.z === floor)
  const labels = map.labels.filter(l => l.z === floor)
  const mats = (map.materials ?? []).filter(t => t.z === floor)
  const xs = [...rooms.map(r => r.x), ...labels.map(l => l.x), ...mats.map(t => t.x)]
  const ys = [...rooms.map(r => r.y), ...labels.map(l => l.y), ...mats.map(t => t.y)]
  const rect = svg.getBoundingClientRect()
  if (!xs.length || !rect.width) { view.s = 3; view.tx = rect.width / 2; view.ty = rect.height / 2; applyView(); return }
  const minX = Math.min(...xs) - 20, maxX = Math.max(...xs) + 20, minY = Math.min(...ys) - 20, maxY = Math.max(...ys) + 20
  view.s = Math.max(0.3, Math.min(8, Math.min(rect.width / (maxX - minX), rect.height / (maxY - minY))))
  view.tx = rect.width / 2 - ((minX + maxX) / 2) * view.s
  view.ty = rect.height / 2 - ((minY + maxY) / 2) * view.s
  applyView()
}

// ── Drawing ─────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

function render() {
  byId = new Map(map.rooms.map(r => [r.id, r]))
  const here = map.rooms.filter(r => r.z === floor)
  // lines: one per pair of rooms; dashed when only one way, and coloured by
  // the move the way Lichborne colours them (classifyMove): compass moves
  // plain, climbs and every other move (go, up, out, swim…) in their own colour
  const seen = new Set<string>()
  let lines = ''
  for (const r of here) for (const e of r.exits) {
    if (e.hidden) continue
    const t = byId.get(e.to)
    if (!t || t.z !== floor || t.id === r.id) continue
    const key = r.id < t.id ? `${r.id}-${t.id}` : `${t.id}-${r.id}`
    if (seen.has(key)) continue
    seen.add(key)
    const back = t.exits.some(x => x.to === r.id && !x.hidden)
    const cat = classifyMove(e.move || e.exit)
    lines += `<line class="ln${back ? '' : ' oneway'}${cat === 'cardinal' ? '' : ' ' + cat}" x1="${r.x}" y1="${r.y}" x2="${t.x}" y2="${t.y}"/>`
  }
  gLines.innerHTML = lines
  let rooms = ''
  for (const r of here) {
    const sel = selRooms.has(r.id)
    const fill = r.color ? ` style="fill:${r.color}"` : ''
    const up = r.exits.some(e => e.exit === 'up' || (byId.get(e.to)?.z ?? floor) > floor)
    const down = r.exits.some(e => e.exit === 'down' || (byId.get(e.to)?.z ?? floor) < floor)
    const tip = `#${r.id} ${r.title || '(no title)'}${r.linksTo ? `\nAttached to ${doorwayName(r.linksTo)}` : ''}`
    rooms += `<g class="rm${sel ? ' sel' : ''}${r.linksTo ? ' door' : ''}" data-room="${r.id}"><title>${esc(tip)}</title>`
      + `<rect x="${r.x - HALF}" y="${r.y - HALF}" width="8" height="8" rx="1"${fill}/>`
      + (up ? `<path class="updown" d="M${r.x - 1.6} ${r.y - 0.4}l1.6 -2.8l1.6 2.8z"/>` : '')
      + (down ? `<path class="updown" d="M${r.x - 1.6} ${r.y + 0.4}l1.6 2.8l1.6 -2.8z"/>` : '')
      + `</g>`
  }
  gRooms.innerHTML = rooms
  let labels = ''
  map.labels.forEach((l, i) => {
    if (l.z !== floor) return
    labels += `<g class="lbl${selLabel === i || selLabels.has(i) ? ' sel' : ''}" data-label="${i}"><text x="${l.x + 1}" y="${l.y + 1}" dominant-baseline="text-before-edge" style="pointer-events:all;cursor:move">${esc(l.text || '(empty label)')}</text></g>`
  })
  gLabels.innerHTML = labels
  drawMaterials()
  renderFloors()
  updateStatus()
  scheduleArt()
  drawLich()
  scheduleMatch()
}

// ── Materials ───────────────────────────────────────────────────────────────
// Pictures placed on the map (materials.ts). The editor shows each one as its
// own image at full sharpness, in its layer between the painted paths and
// roofs (under / trees / over), so it moves instantly and nothing is repainted;
// the saved picture and the Preview paint them in the same order. Over them
// all sits a box per material to click and drag. With the picture off they
// show as dashed outlines so they can still be found.

const matSize = (t: DaMapMaterial) => {
  const info = materialInfo(t.item)
  const sc = t.scale ?? 1
  return info ? { w: info.w / MATERIAL_PX * sc, h: info.h / MATERIAL_PX * sc } : { w: 8, h: 8 }
}
const matTransform = (t: DaMapMaterial) => `translate(${t.x} ${t.y}) rotate(${t.rot ?? 0})`
function matImageHtml(t: DaMapMaterial, i: number) {
  const { w, h } = matSize(t)
  return `<g data-mi="${i}" transform="${matTransform(t)}"><image href="materials/${t.item}.png" x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" preserveAspectRatio="none"/></g>`
}
function matHitHtml(t: DaMapMaterial, i: number) {
  const { w, h } = matSize(t)
  return `<g class="mat${selMat === i ? ' sel' : ''}${artOn ? '' : ' bare'}" data-mat="${i}" transform="${matTransform(t)}">`
    + `<title>${esc(materialInfo(t.item)?.name ?? t.item)}</title><rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}"/></g>`
}
function drawMaterials() {
  const img = { under: '', trees: '', over: '' }
  let hits = ''
  ;(map.materials ?? []).forEach((t, i) => {
    if (t.z !== floor) return
    const info = materialInfo(t.item)
    if (artOn && info) img[info.layer] += matImageHtml(t, i)
    hits += matHitHtml(t, i)
  })
  for (const k of ['under', 'trees', 'over'] as const) gMatImg[k].innerHTML = img[k]
  gMats.innerHTML = hits
  drawMatHandles()
}
/** While one is dragged: move just its image and box (rebuilding them all would be slow with many trees). */
function redrawMat(i: number) {
  const t = map.materials![i]
  const swap = (el: Element | null, html: string) => { if (el) el.outerHTML = html }
  swap(document.querySelector(`[data-mi="${i}"]`), matImageHtml(t, i))
  swap(gMats.querySelector(`[data-mat="${i}"]`), matHitHtml(t, i))
  drawMatHandles()
}
/** The selected material's outline, its four corner handles (resize) and the turn handle above it. */
function drawMatHandles() {
  const t = selMat != null ? map.materials?.[selMat] : undefined
  if (!t || t.z !== floor) { gMatSel.innerHTML = ''; return }
  const { w, h } = matSize(t)
  const k = 1 / view.s            // one screen pixel, in map units
  const hs = 7 * k, stalk = 18 * k
  const corner = (x: number, y: number, c: string) => `<rect class="mh" data-handle="${c}" x="${x - hs / 2}" y="${y - hs / 2}" width="${hs}" height="${hs}" style="stroke-width:${1.2 * k}"/>`
  gMatSel.innerHTML = `<g transform="translate(${t.x} ${t.y}) rotate(${t.rot ?? 0})">`
    + `<rect class="mo" x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" style="stroke-width:${1.5 * k};stroke-dasharray:${5 * k} ${3 * k}"/>`
    + `<line class="mo" x1="0" y1="${-h / 2}" x2="0" y2="${-h / 2 - stalk}" style="stroke-width:${1.2 * k}"/>`
    + `<circle class="mh" data-handle="rot" cx="0" cy="${-h / 2 - stalk}" r="${hs * 0.62}" style="stroke-width:${1.2 * k}"><title>Drag to turn it (hold Alt to turn freely)</title></circle>`
    + corner(-w / 2, -h / 2, 'nw') + corner(w / 2, -h / 2, 'ne') + corner(w / 2, h / 2, 'se') + corner(-w / 2, h / 2, 'sw')
    + `</g>`
}
function hitMat(t: EventTarget | null): number | null {
  const g = (t as Element | null)?.closest?.('[data-mat]')
  return g ? Number(g.getAttribute('data-mat')) : null
}
function selectMat(i: number | null) {
  selRooms = new Set(); selLabel = null; selLabels = new Set(); selMat = i
  render(); renderProps()
}
function placeMaterial(item: string, x: number, y: number, keepPlacing: boolean) {
  change(() => { (map.materials ??= []).push({ item, x: Math.round(x * 2) / 2, y: Math.round(y * 2) / 2, z: floor }) }, { props: false })
  if (!keepPlacing) setPlacing(null)
  selectMat(map.materials!.length - 1)
}
function setPlacing(item: string | null) {
  placing = item
  svg.classList.toggle('placing', !!item)
  for (const b of document.querySelectorAll<HTMLButtonElement>('#materials .mat-pick')) b.classList.toggle('on', b.dataset.item === item)
  updateStatus()
}
function materialsPanel() {
  const panel = $('#materials')
  panel.replaceChildren()
  const head = h('div', { class: 'mat-head' }, h('b', {}, 'Materials'))
  const close = h('button', { class: 'small', title: 'Close the materials' }, '✕')
  close.onclick = () => toggleMaterials(false)
  head.append(close)
  panel.append(head, h('p', { class: 'hint' }, 'Click one, then click the map to put it there. Shift-click the map to keep placing it. Esc stops.'))
  for (const g of MATERIALS) {
    const sec = h('details', {}, h('summary', {}, g.name))
    if (g.id === 'trees') (sec as HTMLDetailsElement).open = true
    const grid = h('div', { class: 'mat-grid' })
    for (const it of g.items) {
      const b = h('button', { class: 'mat-pick', title: it.name }, h('img', { src: `materials/${it.id}.png`, alt: '', loading: 'lazy', decoding: 'async' }), h('span', {}, it.name))
      b.dataset.item = it.id
      b.onclick = () => setPlacing(placing === it.id ? null : it.id)
      grid.append(b)
    }
    sec.append(grid)
    panel.append(sec)
  }
}
function toggleMaterials(on: boolean = $('#materials').hidden === true) {
  $('#materials').hidden = !on
  ;($('#materials-btn') as HTMLButtonElement).classList.toggle('on', on)
  if (on && !$('#materials').childElementCount) materialsPanel()
  if (!on) setPlacing(null)
}
function renderMatProps(i: number) {
  const t = map.materials![i]
  const info = materialInfo(t.item)
  props.append(h('h2', {}, info ? `${info.group}: ${info.name}` : t.item))
  if (!info) props.append(h('p', { class: 'warn' }, "This editor doesn't have this material, so it isn't painted. A newer editor may."))
  props.append(field('Size %', numBox(Math.round((t.scale ?? 1) * 100), v => { const n = Math.min(2000, Math.max(5, v ?? 100)); t.scale = n === 100 ? undefined : n / 100 }), "100 is the picture's own size. Or drag a corner on the map."))
  props.append(field('Turn °', numBox(Math.round(t.rot ?? 0), v => { const r = (((v ?? 0) % 360) + 360) % 360; t.rot = r || undefined }), 'Degrees clockwise. Or drag the round handle above it on the map (Alt turns it freely, otherwise in 15° steps).'))
  props.append(field('X', numBox(t.x, v => { t.x = v! })))
  props.append(field('Y', numBox(t.y, v => { t.y = v! })))
  const turn = h('button', { title: 'Turn it a quarter turn clockwise (] turns 15°, [ turns back)' }, '↻ 90°')
  turn.onclick = () => change(() => { t.rot = (((t.rot ?? 0) + 90) % 360) || undefined })
  const front = h('button', { title: 'Paint it on top of the other materials of its kind' }, 'Bring to front')
  front.onclick = () => moveMat(i, 'front')
  const back = h('button', { title: 'Paint it underneath the other materials of its kind' }, 'Send to back')
  back.onclick = () => moveMat(i, 'back')
  const dup = h('button', { title: 'Make a copy beside it' }, 'Duplicate')
  dup.onclick = () => { change(() => { map.materials!.push({ ...t, x: t.x + 10, y: t.y + 10 }) }, { props: false }); selectMat(map.materials!.length - 1) }
  const del = h('button', { class: 'danger' }, 'Delete')
  del.onclick = () => deleteSelection()
  props.append(h('div', { class: 'row' }, turn, front, back), h('div', { class: 'row' }, dup, del))
  props.append(h('p', { class: 'hint' }, info?.layer === 'under' ? 'Painted under roads, bridges and roofs.' : info?.layer === 'trees' ? 'Painted over roads and bridges, under roofs.' : 'Painted on top of everything.'))
  props.append(h('p', { class: 'hint' }, 'Drag it to move it, a corner to resize it, the round handle to turn it. Arrow keys nudge it. It becomes part of the map\'s picture: make the picture again after changing it.'))
}
function moveMat(i: number, to: 'front' | 'back') {
  const list = map.materials!
  change(() => { const [t] = list.splice(i, 1); if (to === 'front') list.push(t); else list.unshift(t) }, { props: false })
  selectMat(to === 'front' ? list.length - 1 : 0)
}

// ── Lich room numbers ───────────────────────────────────────────────────────
// Lich's own map (read from the Lich install, never changed) and the Lich room
// each square matches, worked out with Lichborne's own matcher. Matching looks
// at one map at a time, so it's the same answer Lichborne gets. Nothing here is
// saved: a number typed in a room's "Lich room #" box is the only one stored.

let lichDb: Map<number, LichRoom> | null = null
let lichNote = 'Looking for Lich\'s map…'
let lichOf = new Map<number, number>()        // room # → Lich room #
let lichTimer = 0, lichKey = ''
let showLich = localStorage.getItem('damaps-editor.lich-numbers') !== 'off'
const gLich = $<SVGGElement>('#layer-lich')

async function loadLich() {
  lichNote = 'Reading Lich\'s map…'
  updateLichInfo()
  const r = await api.lichMap()
  if ('text' in r) {
    try {
      const rows = JSON.parse(r.text) as LichRoom[]
      const db = new Map<number, LichRoom>()
      for (const x of rows) if (typeof x?.id === 'number') db.set(x.id, x)
      lichDb = db
      lichNote = `Lich's map: ${db.size.toLocaleString()} rooms (${r.file.split(/[\\/]/).pop()}).`
    } catch { lichDb = null; lichNote = `Lich's map couldn't be read: ${r.file}` }
  } else {
    lichDb = null
    lichNote = r.missing === 'lich'
      ? 'Lich wasn\'t found, so rooms can\'t show their Lich numbers. If Lich is installed, click Choose Lich folder…'
      : 'Lich was found, but not its DragonRealms map (data\\DR\\map-<number>.json). Lich downloads it when you log in with it. Or click Choose Lich folder…'
  }
  lichKey = ''
  rematch()
}
function scheduleMatch() {
  clearTimeout(lichTimer)
  lichTimer = window.setTimeout(rematch, 350)
}
function rematch() {
  if (lichDb && map.rooms.length) {
    // only when the rooms changed (render also runs for a click or a floor change)
    const key = JSON.stringify(map.rooms)
    if (key !== lichKey) {
      lichKey = key
      const zone = damapToZone(map)
      zone.id = 'm'
      const res = matchGenieToLich(new Map([['m', zone]]), lichDb)
      lichOf = new Map()
      // squares attached to another map match too (Lichborne walks to them with go2)
      for (const m of [res.lichOf, res.stubLichOf]) for (const [k, v] of m) lichOf.set(Number(k.slice(k.lastIndexOf(':') + 1)), v)
    }
  } else { lichOf = new Map(); lichKey = '' }
  drawLich()
  updateLichInfo()
}
/** Rooms with no Lich room behind them (doorways aren't rooms). */
function unmatchedRooms(): number[] {
  return map.rooms.filter(r => !r.linksTo && !lichOf.has(r.id)).map(r => r.id)
}
function drawLich() {
  if (!showLich || !lichDb) { gLich.innerHTML = ''; return }
  // The number is drawn INSIDE its own room, so it can't be read as the
  // neighbour's: rooms are often only 2 apart, and a number under a room
  // landed on top of the room below it. A stair marker (▲ ▼) keeps its half.
  let s = ''
  for (const r of map.rooms) {
    if (r.z !== floor) continue
    const l = lichOf.get(r.id)
    // an attached square with no Lich room is fine (it opens its map): no ⚠ for it
    if (r.linksTo && l == null) continue
    const up = r.exits.some(e => e.exit === 'up' || (byId.get(e.to)?.z ?? floor) > floor)
    const down = r.exits.some(e => e.exit === 'down' || (byId.get(e.to)?.z ?? floor) < floor)
    const y = up && !down ? r.y + 2 : down && !up ? r.y - 2 : r.y
    if (l == null) {
      s += `<rect class="nolich" x="${r.x - HALF - 0.6}" y="${r.y - HALF - 0.6}" width="${2 * HALF + 1.2}" height="${2 * HALF + 1.2}" rx="1.6"/>`
        + `<text class="lichno none" x="${r.x}" y="${y}">?</text>`
    } else s += `<text class="lichno${r.lich ? ' set' : ''}" x="${r.x}" y="${y}">${l}</text>`
  }
  gLich.innerHTML = s
}
function lichRoomText(r: DaMapRoom): string {
  if (!lichDb) return lichNote
  if (r.lich != null && !lichDb.has(r.lich)) return `⚠ Lich's map has no room #${r.lich}. Check the number, or clear it to let Da'Maps match the room by itself.`
  const l = lichOf.get(r.id)
  if (l == null) return r.linksTo
    ? 'Not matched to a Lich room. That\'s fine for a square attached to another map, but with a Lich room # Lichborne can also walk players to it (go2).'
    : '⚠ Not matched to a Lich room. Check that the title and description match the game exactly, or type the Lich room # above.'
  const t = lichTitle(lichDb.get(l)!)
  return `${r.lich ? 'Set by hand to' : 'Matched to'} Lich room #${l}${t ? `: ${t}` : ''}.${r.linksTo ? ' Lichborne walks players to it with go2.' : ''}`
}
function lichMapText(): string {
  if (!lichDb) return lichNote
  const rooms = map.rooms.filter(r => !r.linksTo).length
  if (!rooms) return lichNote
  const n = rooms - unmatchedRooms().length
  return `${lichNote} This map: ${n} of ${rooms} rooms matched${n === rooms ? ' ✓' : ''}.`
}
/** Updates the Lich lines in the side panel in place (never rebuilds it: you may be typing). */
function updateLichInfo() {
  const stats = document.getElementById('lich-stats')
  if (stats) stats.textContent = lichMapText()
  const un = document.getElementById('lich-unmatched') as HTMLButtonElement | null
  if (un) un.disabled = !lichDb || !unmatchedRooms().length
  const one = selRooms.size === 1 ? byId.get([...selRooms][0]) : undefined
  const line = document.getElementById('lich-room')
  if (line && one) line.textContent = lichRoomText(one)
  const box = document.getElementById('lich-input') as HTMLInputElement | null
  if (box && one) box.placeholder = lichOf.has(one.id) ? String(lichOf.get(one.id)) : ''
  // the Automatic choice names what it follows, which can change once Lich's map has matched
  const auto = document.querySelector('#inside-one option[value="auto"]') as HTMLOptionElement | null
  if (auto && one) { const a = autoIndoor(one); auto.textContent = `Automatic: ${inOut(a.indoor)} (${a.from})` }
}
function toggleLichNumbers() {
  showLich = !showLich
  localStorage.setItem('damaps-editor.lich-numbers', showLich ? 'on' : 'off')
  api.setMenuCheck('lich-numbers', showLich)
  drawLich()
}

// ── Preview ─────────────────────────────────────────────────────────────────
// The map as it is now (unsaved changes too) for the Preview window, which
// shows it with Lichborne's own Da'Maps view. Every floor with paths or roofs
// is painted fresh, the way Make picture would; a picture painted outside the
// editor is read from the art folder. Nothing is saved.

let previewSeq = 0, previewBusy = false
async function sendPreview() {
  if (previewBusy) return
  previewBusy = true
  try {
    status.textContent = 'Preparing the preview…'
    const seq = ++previewSeq
    const handPainted = (map.art ?? []).filter(a => !a.stamp)
    const art: DaMapArt[] = [...handPainted]
    const pictures: { file: string; bytes: ArrayBuffer }[] = []
    await brushes?.materialsLoaded
    if (brushes) for (const z of floors()) {
      if (!floorHasArt(map, z) || handPainted.some(a => a.z === z)) continue
      const bb = floorBounds(map, z)!
      const scale = Math.min(3, 12000 / Math.max(bb.w, bb.h))
      const img = await paintImage(z, bb, scale, 'save')
      if (!img) continue
      const file = `preview-${seq}@${z}.webp`
      pictures.push({ file, bytes: await img.arrayBuffer() })
      art.push({ z, file, x: bb.x, y: bb.y, scale, width: Math.round(bb.w * scale), height: Math.round(bb.h * scale), stamp: artStamp(map, z) })
    }
    // the room the preview opens on: the selected one, else one on this floor near the middle of the view
    const rect = svg.getBoundingClientRect()
    const mid = { x: (rect.width / 2 - view.tx) / view.s, y: (rect.height / 2 - view.ty) / view.s }
    const sel = selRooms.size ? lichOf.get([...selRooms][0]) : undefined
    const near = map.rooms.filter(r => r.z === floor && lichOf.has(r.id))
      .sort((a, b) => Math.hypot(a.x - mid.x, a.y - mid.y) - Math.hypot(b.x - mid.x, b.y - mid.y))[0]
    const anchor = sel ?? (near ? lichOf.get(near.id)! : [...lichOf.values()][0] ?? null)
    await api.sendPreview({ text: stringifyDamap({ ...map, art }), pictures, mapPath: filePath, light: lightBg, anchor, name: map.name })
    updateStatus()
  } catch (err) {
    status.textContent = `Couldn't prepare the preview: ${(err as Error).message}`
  } finally { previewBusy = false }
}

// ── Find a room ─────────────────────────────────────────────────────────────
// By its room # on this map, a Lich room #, or part of its title. A number no room has
// also finds the exits that lead to it, so a missing room can be tracked down.
type FindHit = { id: number; text: string; why: string }
const findBox = $<HTMLInputElement>('#find')
const findList = $<HTMLDivElement>('#find-results')
let findHits: FindHit[] = [], findOn = 0

function roomLine(r: DaMapRoom) { return `#${r.id} ${r.title || '(no title)'}` }
function findRoomsFor(q: string): FindHit[] {
  q = q.trim()
  if (!q) return []
  const hits: FindHit[] = [], seen = new Set<string>()
  const add = (r: DaMapRoom, why: string) => { const k = `${r.id}|${why}`; if (!seen.has(k)) { seen.add(k); hits.push({ id: r.id, text: roomLine(r), why }) } }
  const num = /^#?\s*(\d+)$/.exec(q)
  if (num) {
    const n = Number(num[1])
    const own = byId.get(n)
    if (own) add(own, `Room #${n} on this map · ${floorName(own.z)}`)
    else for (const r of map.rooms) if (r.exits.some(x => x.to === n)) add(r, `No room #${n} on this map: this room has an exit "${r.exits.find(x => x.to === n)!.move || '?'}" to it · ${floorName(r.z)}`)
    const onMap = map.rooms.filter(r => (r.lich ?? lichOf.get(r.id)) === n)
    for (const r of onMap) add(r, `Lich room #${n}${r.lich ? ' (set by hand)' : ''} · ${floorName(r.z)}`)
    if (!onMap.length && lichDb?.has(n)) {
      const lr = lichDb.get(n)!
      for (const r of map.rooms) {
        const l = r.lich ?? lichOf.get(r.id)
        const way = l != null ? lichDb.get(l)?.wayto?.[String(n)] : undefined
        if (way !== undefined) add(r, `Lich #${n} (${lichTitle(lr) || 'untitled'}) isn't on this map: Lich has an exit "${typeof way === 'string' ? way : 'script'}" to it from here · ${floorName(r.z)}`)
      }
      if (!hits.length) return [{ id: -1, text: `Lich #${n}: ${lichTitle(lr) || 'untitled'}`, why: 'Not on this map, and no room here leads to it in Lich\'s map' }]
    }
    return hits
  }
  const low = q.toLowerCase()
  for (const r of map.rooms) {
    if (hits.length >= 40) break
    if (r.title.toLowerCase().includes(low)) add(r, floorName(r.z))
    else if (r.aliases?.some(a => a.toLowerCase().includes(low))) add(r, `Also called ${r.aliases.find(a => a.toLowerCase().includes(low))} · ${floorName(r.z)}`)
  }
  return hits
}
function renderFind() {
  findList.replaceChildren()
  if (!findBox.value.trim()) { findList.hidden = true; return }
  findList.hidden = false
  if (!findHits.length) { findList.append(h('div', { class: 'none' }, 'No room found')); return }
  findHits.forEach((f, i) => {
    const b = h('button', { class: i === findOn ? 'on' : '' }, f.text, h('span', { class: 'why' }, f.why)) as HTMLButtonElement
    b.onmousedown = ev => { ev.preventDefault(); pickFind(i) }
    findList.append(b)
  })
}
function pickFind(i: number) {
  const f = findHits[i]
  if (!f || f.id < 0) return
  showRooms([f.id])
  findList.hidden = true
}
findBox.addEventListener('input', () => { findHits = findRoomsFor(findBox.value); findOn = 0; renderFind() })
findBox.addEventListener('focus', () => { if (findBox.value.trim()) { findHits = findRoomsFor(findBox.value); renderFind() } })
findBox.addEventListener('blur', () => { findList.hidden = true })
findBox.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { e.preventDefault(); findOn = Math.min(findHits.length - 1, findOn + 1); renderFind() }
  else if (e.key === 'ArrowUp') { e.preventDefault(); findOn = Math.max(0, findOn - 1); renderFind() }
  else if (e.key === 'Enter') { e.preventDefault(); pickFind(findOn) }
  else if (e.key === 'Escape') { findList.hidden = true; findBox.blur() }
})

/** Select rooms and bring them into view, going to their floor if none are on this one. */
function showRooms(ids: number[]) {
  const rooms = ids.map(id => byId.get(id)).filter((r): r is DaMapRoom => !!r)
  if (!rooms.length) return
  if (!rooms.some(r => r.z === floor)) floor = rooms[0].z
  const here = rooms.filter(r => r.z === floor)
  select(here.map(r => r.id))
  const xs = here.map(r => r.x), ys = here.map(r => r.y)
  const rect = svg.getBoundingClientRect()
  if (rect.width) {
    const minX = Math.min(...xs) - 30, maxX = Math.max(...xs) + 30, minY = Math.min(...ys) - 30, maxY = Math.max(...ys) + 30
    view.s = Math.max(0.3, Math.min(view.s, 8, rect.width / (maxX - minX), rect.height / (maxY - minY)))
    view.tx = rect.width / 2 - ((minX + maxX) / 2) * view.s
    view.ty = rect.height / 2 - ((minY + maxY) / 2) * view.s
    applyView()
  }
  const elsewhere = rooms.length - here.length
  status.textContent = `Selected ${here.length} room${here.length === 1 ? '' : 's'} on this floor${elsewhere ? `, and ${elsewhere} more on other floors` : ''}`
}
/** "3 rooms have no exits" said about the one room you're looking at. */
function roomIssueText(t: string): string {
  if (/no exits/.test(t)) return 'This room has no exits, and nothing leads to it. Link it to a neighbour with the Link tool.'
  if (/no title/.test(t)) return 'This room has no title. Type it exactly as the game shows it.'
  if (/isn't on this map/.test(t)) return 'One of this room\'s exits leads to a room that isn\'t on this map. Check its To # below.'
  if (/used twice/.test(t)) return 'Another room has the same room number.'
  return t
}

// ── Picture ─────────────────────────────────────────────────────────────────
// The floor's picture, painted from the map (paint.ts), under the rooms. Made
// again a moment after each change, at a size that keeps big maps quick.

let brushes: Brushes | null = null
let artOn = localStorage.getItem('damaps-editor.art') !== 'off'
let artTimer = 0, artKey = ''
loadBrushes().then(b => { brushes = b; scheduleArt(); drawMaterials() }).catch(err => { console.error(err); status.textContent = `The picture brushes didn't load: ${(err as Error).message}` })
function scheduleArt(delay = 30) {
  clearTimeout(artTimer)
  artTimer = window.setTimeout(drawArt, delay)
}
type BB = { x: number; y: number; w: number; h: number }
const scratch = document.createElement('canvas')
/** Paint one part of the floor (paths or roofs) into a canvas covering `area` at `k` pixels per map unit. */
function paintPart(cv: HTMLCanvasElement, fo: SVGForeignObjectElement, part: 'paths' | 'roofs' | null, area: BB, k: number) {
  if (!part) { fo.setAttribute('width', '0'); fo.setAttribute('height', '0'); return }
  const W = Math.max(1, Math.round(area.w * k)), H = Math.max(1, Math.round(area.h * k))
  scratch.width = W; scratch.height = H
  paintFloor(scratch.getContext('2d')!, map, floor, brushes!, { ox: area.x, oy: area.y, scale: k, parts: part })
  cv.width = W; cv.height = H
  const g = cv.getContext('2d')!
  // on the light background, shown the way Lichborne shows a picture on a light theme
  g.filter = lightBg ? LIGHT_PICTURE_FILTER : 'none'
  g.drawImage(scratch, 0, 0)
  fo.setAttribute('x', String(area.x)); fo.setAttribute('y', String(area.y))
  fo.setAttribute('width', String(area.w)); fo.setAttribute('height', String(area.h))
}
/**
 * The floor's paths and roofs, as two pictures under and over the trees.
 * Painted for the part of the map on screen (and a margin round it) at the
 * screen's own resolution, so they're as sharp as the brushes at any zoom.
 * Painted again when the paths or roofs change, or the view moves or zooms;
 * moving a material repaints nothing (materials are their own images).
 */
function drawArt() {
  ;($('#art-toggle') as HTMLButtonElement).classList.toggle('on', artOn)
  const noMats = { ...map, materials: undefined }
  const paths = floorHasPaths(map, floor), roofs = floorHasRoofs(map, floor)
  const bb = floorBounds(noMats, floor)
  const rect = svg.getBoundingClientRect()
  if (!artOn || !brushes || !bb || !(paths || roofs) || !rect.width) {
    artKey = ''
    paintPart(cvPaths, foPaths, null, bb ?? { x: 0, y: 0, w: 0, h: 0 }, 1); paintPart(cvRoofs, foRoofs, null, bb ?? { x: 0, y: 0, w: 0, h: 0 }, 1)
    return
  }
  // what's on screen, plus a quarter screen round it so a short pan doesn't show an edge, cut to the floor
  const vw = rect.width / view.s, vh = rect.height / view.s
  const vx = -view.tx / view.s - vw / 4, vy = -view.ty / view.s - vh / 4
  const x = Math.max(bb.x, vx), y = Math.max(bb.y, vy)
  const area = { x, y, w: Math.min(bb.x + bb.w, vx + vw * 1.5) - x, h: Math.min(bb.y + bb.h, vy + vh * 1.5) - y }
  if (area.w <= 0 || area.h <= 0) return
  // the screen's pixels per map unit (no more than the brushes have), and never a canvas too big to make
  const k = Math.min(view.s * (window.devicePixelRatio || 1), 32, 8192 / area.w, 8192 / area.h)
  const key = `${floor}|${lightBg}|${artStamp(noMats, floor)}|${area.x},${area.y},${area.w},${area.h}|${k}`
  if (key === artKey) return
  artKey = key
  paintPart(cvPaths, foPaths, paths ? 'paths' : null, area, k)
  paintPart(cvRoofs, foRoofs, roofs ? 'roofs' : null, area, k)
}
/**
 * Paint a floor into an image: a WebP, transparent where nothing is drawn so
 * the map's own background shows through. It encodes in well under a second
 * and is about a tenth of a PNG's size for players to download.
 */
function paintImage(z: number, bb: { x: number; y: number; w: number; h: number }, scale: number, use: 'preview' | 'save', parts: 'all' | 'paths' | 'roofs' = 'all', m: DaMapFile = map): Promise<Blob | null> {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(bb.w * scale)); c.height = Math.max(1, Math.round(bb.h * scale))
  paintFloor(c.getContext('2d')!, m, z, brushes!, { ox: bb.x, oy: bb.y, scale, parts })
  // On the light background the preview is shown the way Lichborne shows it
  // on a light theme (LIGHT_PICTURE_FILTER, drawn once here, never a live
  // filter). The picture that's saved is always the plain one.
  const out = use === 'preview' && lightBg ? lighten(c) : c
  return new Promise(ok => out.toBlob(ok, 'image/webp', use === 'preview' ? 0.85 : 0.9))
}
function lighten(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = src.width; c.height = src.height
  const ctx = c.getContext('2d')
  if (!ctx) return src
  ctx.filter = LIGHT_PICTURE_FILTER
  ctx.drawImage(src, 0, 0)
  return c
}
// ── Light background ────────────────────────────────────────────────────────
// View → Light background. Only the editor's look changes; maps and saved
// pictures are the same either way.

let lightBg = localStorage.getItem('damaps-editor.theme') === 'light'
function applyTheme() {
  if (lightBg) document.documentElement.dataset.theme = 'light'
  else delete document.documentElement.dataset.theme
  // the materials are shown as their own images: brighten them the way the painted picture is
  for (const g of Object.values(gMatImg)) g.style.filter = lightBg ? LIGHT_PICTURE_FILTER : ''
  api.setLight(lightBg)
}
function toggleLight() {
  lightBg = !lightBg
  localStorage.setItem('damaps-editor.theme', lightBg ? 'light' : 'dark')
  applyTheme()
  drawArt()
  api.previewLight(lightBg)
}
applyTheme()

function toggleArt() {
  artOn = !artOn
  localStorage.setItem('damaps-editor.art', artOn ? 'on' : 'off')
  scheduleArt()
  drawMaterials()
}

/** How each floor's saved picture compares with the map now. */
function pictureState(z: number): 'none' | 'ok' | 'old' | 'unused' | 'painted' {
  const a = map.art?.find(x => x.z === z)
  // no stamp: painted some other way (by hand in Clip Studio), so the editor can't judge it
  if (a && !a.stamp) return 'painted'
  if (!floorHasArt(map, z)) return a ? 'unused' : 'none'
  if (!a) return 'none'
  return a.stamp === artStamp(map, z) ? 'ok' : 'old'
}
/** Pictures are named after the .damap file (Crossing.damap → Crossing@0.webp). */
const artStem = (m: DaMapFile = map, p: string | null = filePath) =>
  ((p ? p.split(/[\\/]/).pop()!.replace(/\.damap$/i, '') : '') || m.file.replace(/\.xml$/i, '') || 'Map').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_')

/** Paint every floor that has roads or buildings, save the pictures, and remember them in the map. */
/** Paint floor z of m and save it in the art folder beside mapPath; returns its art entry. */
async function paintPicture(m: DaMapFile, z: number, mapPath: string, single: boolean): Promise<DaMapArt> {
  const bb = floorBounds(m, z)!
  // 3 pixels per map unit, as the hand-painted Crossing; smaller for a huge floor
  const scale = Math.min(3, 12000 / Math.max(bb.w, bb.h))
  const img = await paintImage(z, bb, scale, 'save', 'all', m)
  if (!img || img.type !== 'image/webp') throw new Error(`${floorName(z)} couldn't be painted (too big?)`)
  const file = single && z === 0 ? `${artStem(m, mapPath)}.webp` : `${artStem(m, mapPath)}@${z}.webp`
  await api.saveArt(mapPath, file, await img.arrayBuffer())
  return { z, file, x: bb.x, y: bb.y, scale, width: Math.round(bb.w * scale), height: Math.round(bb.h * scale), stamp: artStamp(m, z) }
}

// ── Pictures made when saving ──────────────────────────────────────────────
// Saving paints the pictures of the floors that need it (no picture yet, or
// older than the map) and drops ones with nothing left to draw, after the map
// itself is written, so Save stays quick and the picture follows a moment
// later. It paints a copy of the map as it was saved, so edits made meanwhile
// wait for the next save. A floor still using a hand-painted picture is only
// replaced if you say so (asked once per map).
const keepHandPainted = new Set<string>()
let autoBusy = false, autoAgain = false
async function autoPictures(text: string, mapPath: string) {
  if (!brushes) return
  if (autoBusy) { autoAgain = true; return }
  autoBusy = true
  try {
    await brushes.materialsLoaded
    const m = parseDamap(text)
    const zs = [...new Set([...m.rooms.map(r => r.z), ...(m.materials ?? []).map(t => t.z), ...(m.art ?? []).map(a => a.z)])]
    const art = m.art ?? []
    const want = zs.filter(z => floorHasArt(m, z))
    const hand = want.filter(z => { const a = art.find(x => x.z === z); return a && !a.stamp })
    let replaceHand = false
    if (hand.length && !keepHandPainted.has(mapPath)) {
      replaceHand = confirm(`${hand.map(z => `${floorName(z)} (${art.find(a => a.z === z)!.file})`).join(', ')} still ${hand.length === 1 ? 'uses a picture' : 'use pictures'} painted outside the editor, so your roads, roofs and materials don't show in Lichborne.\n\nReplace ${hand.length === 1 ? 'it' : 'them'} with the editor's picture now, and every time you save?`)
      if (!replaceHand) keepHandPainted.add(mapPath)
    }
    const single = want.length === 1
    const todo = want.filter(z => {
      const a = art.find(x => x.z === z)
      if (!a) return true
      if (!a.stamp) return replaceHand
      return a.stamp !== artStamp(m, z) || (single && z === 0) !== !a.file.includes('@')
    })
    const drop = art.filter(a => a.stamp && !want.includes(a.z))
    if (!todo.length && !drop.length) return
    const made: DaMapArt[] = art.filter(a => !todo.includes(a.z) && !drop.includes(a))
    for (const z of todo) {
      status.textContent = `Painting the picture: ${floorName(z)}…`
      made.push(await paintPicture(m, z, mapPath, single))
    }
    made.sort((a, b) => a.z - b.z)
    m.art = made.length ? made : undefined
    await api.save(mapPath, stringifyDamap(m), "")
    // the map on screen gets the same pictures (without counting as an unsaved change)
    if (filePath === mapPath) { map.art = m.art; renderProps() }
    toast('✓ Picture saved', todo.length ? `${todo.length} floor${todo.length === 1 ? '' : 's'} painted into the art folder` : 'old picture removed')
    updateStatus()
  } catch (err) {
    alert(`The map was saved, but its picture couldn't be made:\n\n${(err as Error).message}`)
  } finally {
    autoBusy = false
    if (autoAgain && filePath) { autoAgain = false; autoPictures(stringifyDamap(map), filePath) }
  }
}

let makingPictures = false
async function makePictures() {
  if (autoBusy) { alert('The picture is being painted already; it will be done in a moment.'); return }
  makingPictures = true
  try { await makePicturesNow() } finally { makingPictures = false }
}
async function makePicturesNow() {
  if (!brushes) { alert("The picture brushes haven't loaded."); return }
  const zs = floors().filter(z => floorHasArt(map, z))
  if (!zs.length) { alert('Nothing to draw yet: give some links a surface (Road, Dirt path…), give rooms a roof, or place some materials.'); return }
  if (!filePath || dirty) {
    if (!filePath) alert('Save the map first, so the pictures know where to go.')
    if (!(await save(false)) || !filePath) return
  }
  const handPainted = (map.art ?? []).filter(a => !a.stamp && zs.includes(a.z))
  if (handPainted.length && !confirm(`${handPainted.map(a => `${floorName(a.z)} (${a.file})`).join(', ')} ${handPainted.length === 1 ? 'has a picture' : 'have pictures'} painted outside the editor. Replace ${handPainted.length === 1 ? 'it' : 'them'} with the editor's?`)) return
  await brushes.materialsLoaded
  // pictures of floors this doesn't paint, and that were painted elsewhere, stay
  const made: DaMapArt[] = (map.art ?? []).filter(a => !a.stamp && !zs.includes(a.z))
  try {
    for (const z of zs) {
      status.textContent = `Painting ${floorName(z)}…`
      made.push(await paintPicture(map, z, filePath!, zs.length === 1))
    }
  } catch (err) { alert(`Couldn't make the picture:\n\n${(err as Error).message}`); updateStatus(); return }
  change(() => { map.art = made })
  await save(false)
  const n = made.filter(a => a.stamp).length
  status.textContent = `Made ${n} picture${n === 1 ? '' : 's'}: ${made.filter(a => a.stamp).map(a => a.file).join(', ')} (in the art folder beside your maps)`
}

function floorName(z: number) { return z === 0 ? 'Ground floor' : z > 0 ? `Up ${z}` : `Down ${-z}` }
function floors() {
  return [...new Set([...map.rooms.map(r => r.z), ...map.labels.map(l => l.z), ...(map.materials ?? []).map(t => t.z), ...extraFloors, floor])].sort((a, b) => b - a)
}
function renderFloors() {
  const sel = $('#floor') as HTMLSelectElement
  const fl = floors()
  const html = fl.map(z => `<option value="${z}">${floorName(z)} (${map.rooms.filter(r => r.z === z).length})</option>`).join('')
  if (sel.innerHTML !== html) sel.innerHTML = html
  sel.value = String(floor)
}

let pointerWorld = { x: 0, y: 0 }
function updateStatus() {
  const n = map.rooms.filter(r => r.z === floor).length
  const s = selRooms.size ? ` · ${selRooms.size} selected` : ''
  if (placing) { status.textContent = `Click the map to place ${materialInfo(placing)?.name ?? 'it'} (Shift-click to keep placing it). Esc stops.`; return }
  status.textContent = `${n} rooms on this floor · ${map.rooms.length} in all${s} · x ${Math.round(pointerWorld.x)}, y ${Math.round(pointerWorld.y)} · zoom ${Math.round(view.s * 100)}%`
}

// ── Properties panel ────────────────────────────────────────────────────────

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  for (const k of kids) el.append(k)
  return el
}
function field(label: string, control: HTMLElement, title = '') {
  const f = h('label', { class: 'field' }, h('span', title ? { title } : {}, label), control)
  if (title) f.title = title
  return f
}
/** A text box that edits live and makes one undo step per edit. */
function textBox(value: string, set: (v: string) => void, opts: { area?: boolean; rows?: number; placeholder?: string } = {}) {
  const el = opts.area ? h('textarea', { rows: String(opts.rows ?? 3) }) : h('input', { type: 'text' })
  ;(el as HTMLInputElement).value = value
  if (opts.placeholder) el.setAttribute('placeholder', opts.placeholder)
  let before = ''
  el.addEventListener('focus', () => { before = snapshot() })
  el.addEventListener('input', () => { set((el as HTMLInputElement).value); render(); if (!dirty) markDirty() })
  el.addEventListener('change', () => { if (before && snapshot() !== before) { pushUndo(before); markDirty() } before = snapshot() })
  return el
}
function numBox(value: number | undefined, set: (v: number | undefined) => void, opts: { blankOk?: boolean } = {}) {
  const el = h('input', { type: 'number' }) as HTMLInputElement
  el.value = value == null ? '' : String(value)
  el.addEventListener('change', () => {
    const v = el.value.trim() === '' ? undefined : Number(el.value)
    if (v === undefined && !opts.blankOk) { el.value = value == null ? '' : String(value); return }
    if (v !== undefined && !Number.isFinite(v)) return
    change(() => set(v === undefined ? undefined : Math.round(v)))
  })
  return el
}

// ── Picture helpers (surfaces and buildings) ────────────────────────────────

/** What a roofed room stores in `building`. Roofs no longer go by name
 *  (linked roofed rooms share one), so this is just the title's first part. */
const buildingNameFor = (title: string) => title.split(',')[0].trim() || 'Building'
/** The surface on the path between two rooms (either way's exit), '' for none. */
function surfaceBetween(a: DaMapRoom, b: DaMapRoom): string {
  return a.exits.find(e => e.to === b.id && e.surface)?.surface ?? b.exits.find(e => e.to === a.id && e.surface)?.surface ?? ''
}
/** Set the surface on the path between two rooms, both ways. */
function setSurfaceBetween(a: DaMapRoom, b: DaMapRoom, v: string) {
  for (const [x, y] of [[a, b], [b, a]] as const) for (const e of x.exits) {
    if (e.to !== y.id) continue
    if (v) e.surface = v; else delete e.surface
  }
}
/** A list of the surfaces, with "plain" (no surface) first. */
function surfaceSelect(value: string, mixed = false) {
  const sel = h('select') as HTMLSelectElement
  if (mixed) sel.append(new Option('(mixed)', '*'))
  sel.append(new Option('plain link (not drawn)', ''))
  for (const [id, name] of SURFACES) sel.append(new Option(name, id))
  sel.value = mixed ? '*' : value
  return sel
}
/** Rooms on the same floor that a room has a path with. */
function neighbours(r: DaMapRoom): DaMapRoom[] {
  const out = new Map<number, DaMapRoom>()
  for (const e of r.exits) { const o = byId.get(e.to); if (o && o.id !== r.id && o.z === r.z) out.set(o.id, o) }
  for (const o of map.rooms) if (o.z === r.z && o.id !== r.id && o.exits.some(e => e.to === r.id)) out.set(o.id, o)
  return [...out.values()]
}

function renderProps() {
  props.replaceChildren()
  const rooms = [...selRooms].map(id => byId.get(id)).filter(Boolean) as DaMapRoom[]
  if (selLabel != null && map.labels[selLabel]) return renderLabelProps(selLabel)
  if (selMat != null && map.materials?.[selMat]) return renderMatProps(selMat)
  if (selLabels.size && !rooms.length) return renderLabelsProps()
  if (rooms.length === 1 && !selLabels.size) return renderRoomProps(rooms[0])
  if (rooms.length) return renderManyProps(rooms)
  renderMapProps()
}

function renderMapProps() {
  props.append(h('h2', {}, 'Map'))
  props.append(field('Name', textBox(map.name, v => { map.name = v; updateTitle() }), 'The map\'s name as players will see it'))
  props.append(field('Map id', textBox(map.id, v => { map.id = v }), 'A short id, e.g. 1 for the Crossing. Lichborne uses it behind the scenes to tell maps apart and remember where you were on each. Players never see it. Every map needs a different one.'))
  props.append(h('p', { class: 'hint' }, 'Rename the .damap file and the map\'s name however you like. Leave the map id as it is on an existing map.'))
  if (map.includes?.length) props.append(h('p', { class: 'hint' }, `Also takes in: ${map.includes.map(f => f.replace(/\.xml$/i, '')).join(', ')}`))
  props.append(h('h2', {}, 'Check'))
  const probs = checkDamapIssues(map)
  if (!map.rooms.length) props.append(h('p', { class: 'hint' }, 'No rooms yet. Pick the Room tool (R) and click to place one.'))
  else if (!probs.length) props.append(h('p', { class: 'ok' }, `✓ ${map.rooms.length} rooms, nothing to fix`))
  for (const p of probs) {
    const show = h('button', { class: 'small', title: 'Select these rooms and bring them into view' }, 'Show')
    show.onclick = () => showRooms(p.rooms)
    props.append(h('p', { class: 'warn issue' }, h('span', {}, '⚠ ' + p.text), show))
  }
  props.append(h('h2', {}, 'Lich room numbers'))
  props.append(h('p', { id: 'lich-stats', class: 'hint' }, lichMapText()))
  const unmatched = h('button', {}, 'Show unmatched')
  unmatched.id = 'lich-unmatched'
  unmatched.title = 'Select the rooms that have no Lich room behind them'
  unmatched.onclick = () => showRooms(unmatchedRooms())
  ;(unmatched as HTMLButtonElement).disabled = !lichDb || !unmatchedRooms().length
  const choose = h('button', {}, 'Choose Lich folder…')
  choose.title = 'Where Lich is installed (the folder with lich.rbw in it), if it wasn\'t found by itself'
  choose.onclick = () => api.chooseLich()
  props.append(h('div', { class: 'row' }, unmatched, choose))
  props.append(h('p', { class: 'hint' }, 'The number on each room is the Lich room Da\'Maps matches it to, worked out the same way Lichborne does it, from the room\'s title, description and exits. A ? means no match. View → Show Lich room numbers turns them off.'))
  props.append(h('h2', {}, 'Picture'))
  const zs = [...new Set([...floors(), ...(map.art ?? []).map(a => a.z)])].sort((a, b) => b - a)
  const shown = zs.filter(z => pictureState(z) !== 'none' || floorHasArt(map, z))
  if (!shown.length) props.append(h('p', { class: 'hint' }, 'No roads or buildings yet. Give links a surface (the “as” list in the toolbar, or select rooms) and give rooms a roof, then make the picture here.'))
  for (const z of shown) {
    const st = pictureState(z), name = zs.length > 1 ? `${floorName(z)}: ` : ''
    const text = st === 'painted' ? `✓ ${name}has a picture painted outside the editor (${map.art!.find(a => a.z === z)!.file})`
      : st === 'ok' ? `✓ ${name}picture up to date` : st === 'old' ? `⚠ ${name}picture is older than the map. Make it again.`
      : st === 'unused' ? `⚠ ${name}has a picture but nothing to draw any more; making pictures removes it` : `${name}no picture yet`
    props.append(h('p', { class: st === 'ok' || st === 'painted' ? 'ok' : st === 'none' ? 'hint' : 'warn' }, text))
  }
  const make = h('button', { class: 'primary' }, 'Make picture')
  make.title = 'Paint every floor with roads or buildings and save the pictures in the art folder beside your maps'
  make.onclick = () => { makePictures() }
  const folder = h('button', {}, 'Show art folder')
  ;(folder as HTMLButtonElement).disabled = !filePath
  folder.onclick = () => { if (filePath) api.showArt(filePath) }
  props.append(h('div', { class: 'row' }, make, folder))
  props.append(h('h2', {}, 'Tips'))
  props.append(h('p', { class: 'hint' }, 'Click a room to edit it. Shift-click with the Room tool to draw a street room by room. Help → How to use the editor has the rest.'))
}

function renderLabelProps(i: number) {
  const l = map.labels[i]
  props.append(h('h2', {}, 'Place name'))
  const t = textBox(l.text, v => { l.text = v })
  props.append(field('Text', t))
  props.append(field('X', numBox(l.x, v => { l.x = v! })))
  props.append(field('Y', numBox(l.y, v => { l.y = v! })))
  props.append(field('Floor', numBox(l.z ?? 0, v => { l.z = v! }), '0 is the ground floor, 1 upstairs, -1 below'))
  const del = h('button', { class: 'danger' }, 'Delete place name')
  del.onclick = () => deleteSelection()
  props.append(h('div', { class: 'row' }, del))
  setTimeout(() => { if (!l.text || l.text === 'Place name') { t.focus(); (t as HTMLInputElement).select() } })
}

function colorPicker(current: string | undefined, set: (c: string | undefined) => void) {
  const box = h('div', { class: 'swatches' })
  const none = h('button', { class: `swatch none${current ? '' : ' on'}`, title: 'No colour' })
  none.onclick = () => change(() => set(undefined))
  box.append(none)
  for (const [hex, name] of COLORS) {
    const b = h('button', { class: `swatch${current?.toUpperCase() === hex ? ' on' : ''}`, title: `${name} (${hex})`, style: `background:${hex}` })
    b.onclick = () => change(() => set(hex))
    box.append(b)
  }
  return box
}

/** "Attach to Map": the maps in your folder by name; the map's hidden link key is what's saved. */
function doorwayPicker(r: DaMapRoom) {
  const sel = h('select') as HTMLSelectElement
  const cur = r.linksTo ?? ''
  const own = new Set([map.file, ...(map.includes ?? [])].map(l => l.toLowerCase()))
  const opts = mapIndex.filter(m => !m.links.some(l => own.has(l.toLowerCase())))
  const curMap = cur ? mapForLink(cur) : undefined
  sel.append(new Option('(not attached)', ''))
  for (const m of opts) sel.append(new Option(m.name, m.links[0]))
  // a link name the folder doesn't have: keep it, say so
  if (cur && !curMap) sel.append(new Option(`${cur} (not in your map folder)`, cur))
  sel.value = curMap ? (opts.includes(curMap) ? curMap.links[0] : cur) : cur
  if (curMap && !opts.includes(curMap)) { sel.append(new Option(curMap.name, cur)); sel.value = cur }
  sel.title = sel.selectedOptions[0]?.text ?? ''
  sel.onchange = () => change(() => { if (sel.value) r.linksTo = sel.value; else delete r.linksTo })
  const go = h('button', { class: 'small', title: curMap ? `Open ${curMap.name}` : 'That map isn\'t in your map folder' }, 'Open')
  ;(go as HTMLButtonElement).disabled = !curMap
  go.onclick = () => { if (curMap) openPath(curMap.path) }
  const box = h('div', { class: 'row', style: 'margin-top:0;flex-wrap:nowrap' }, sel, go)
  sel.style.flex = '1'; sel.style.minWidth = '0'
  return box
}

/** Several place names selected (and no rooms). */
function renderLabelsProps() {
  const n = selLabels.size
  props.append(h('h2', {}, `${n} place names selected`))
  props.append(h('p', { class: 'hint' }, 'Drag any of them to move them all. Arrow keys nudge them. Click one on its own to edit its text.'))
  props.append(h('h2', {}, 'Floor'))
  props.append(field('Move to', floorMover([])))
  const del = h('button', { class: 'danger' }, `Delete ${n} place names`)
  del.onclick = () => deleteSelection()
  props.append(h('div', { class: 'row' }, del))
}

/** A floor list that moves these rooms, and the selected place names, to another floor. */
function floorMover(rooms: DaMapRoom[]): HTMLSelectElement {
  const fl = h('select') as HTMLSelectElement
  const fls = [...new Set([...floors(), floor + 1, floor - 1])].sort((a, b) => b - a)
  fl.innerHTML = fls.map(z => `<option value="${z}">${floorName(z)}</option>`).join('')
  fl.value = String(floor)
  fl.onchange = () => change(() => {
    const z = Number(fl.value)
    rooms.forEach(r => { r.z = z })
    for (const i of selLabels) map.labels[i].z = z
  })
  return fl
}

function renderManyProps(rooms: DaMapRoom[]) {
  const nl = selLabels.size
  props.append(h('h2', {}, `${rooms.length} room${rooms.length === 1 ? '' : 's'}${nl ? ` and ${nl} place name${nl === 1 ? '' : 's'}` : ''} selected`))
  props.append(h('p', { class: 'hint' }, 'Drag any of them to move them all. Arrow keys nudge them.'))
  props.append(h('h2', {}, 'Colour for all'))
  props.append(colorPicker(undefined, c => rooms.forEach(r => { if (c) r.color = c; else delete r.color })))
  props.append(h('h2', {}, 'Floor'))
  props.append(field('Move to', floorMover(rooms)))
  // the picture: what the paths between them are, and whether they're one building
  const ids = new Set(rooms.map(r => r.id))
  const pairs: [DaMapRoom, DaMapRoom][] = []
  for (const r of rooms) for (const o of neighbours(r)) if (ids.has(o.id) && r.id < o.id) pairs.push([r, o])
  props.append(h('h2', {}, 'Picture'))
  if (pairs.length) {
    const vals = new Set(pairs.map(([a, b]) => surfaceBetween(a, b)))
    const sel = surfaceSelect([...vals][0], vals.size > 1)
    sel.onchange = () => { if (sel.value !== '*') change(() => pairs.forEach(([a, b]) => setSurfaceBetween(a, b, sel.value))) }
    props.append(field('Path between them', sel, `What the ${pairs.length} path${pairs.length === 1 ? '' : 's'} between these rooms are drawn as`))
  } else props.append(h('p', { class: 'hint' }, 'These rooms have no paths between them. Link them first to give the paths a surface.'))
  const one = h('button', {}, 'Give them a roof')
  one.title = 'Put a roof on all of them: linked rooms with a roof share one roof'
  ;(one as HTMLButtonElement).disabled = rooms.every(r => r.building)
  one.onclick = () => change(() => rooms.forEach(r => { if (!r.building) r.building = buildingNameFor(r.title) }))
  const none = h('button', {}, 'No roof')
  ;(none as HTMLButtonElement).disabled = !rooms.some(r => r.building)
  none.onclick = () => change(() => rooms.forEach(r => { delete r.building; delete r.raised }))
  const roofed = rooms.filter(r => r.building)
  const raise = h('button', {}, 'Raise their roof')
  raise.title = 'One storey up: their own roof, drawn standing on top of the roof they join, still linked. Raise again for another storey.'
  ;(raise as HTMLButtonElement).disabled = !roofed.length || roofed.every(r => (r.raised ?? 0) >= 9)
  raise.onclick = () => change(() => roofed.forEach(r => { r.raised = Math.min(9, (r.raised ?? 0) + 1) }))
  const lower = h('button', {}, 'Lower their roof')
  lower.title = 'One storey down; at the bottom they share the roof of the rooms they join'
  ;(lower as HTMLButtonElement).disabled = !roofed.some(r => r.raised)
  lower.onclick = () => change(() => roofed.forEach(r => { const v = (r.raised ?? 0) - 1; if (v > 0) r.raised = v; else delete r.raised }))
  props.append(h('div', { class: 'row' }, one, none), h('div', { class: 'row' }, raise, lower))
  const levels = [...new Set(roofed.map(r => r.raised ?? 0))]
  if (roofed.length) props.append(h('p', { class: 'hint' }, levels.length === 1 ? (levels[0] ? `Roof raised ${levels[0]} storey${levels[0] === 1 ? '' : 's'}.` : 'Roof not raised.') : 'Their roofs are at different heights.'))
  props.append(field('Indoor / Outdoor', insideSelect(rooms), 'Automatic uses Lich\'s map for a room Lich has, otherwise the roof'))
  props.append(h('h2', {}, 'Edit'))
  const link = h('button', {}, 'Link them in a row')
  link.title = 'Add exits both ways between each room and the next, in the order you selected them'
  link.onclick = () => change(() => { for (let i = 1; i < rooms.length; i++) addLink(rooms[i - 1], rooms[i], false) })
  const del = h('button', { class: 'danger' }, `Delete ${rooms.length} rooms`)
  del.onclick = () => deleteSelection()
  const unlink = h('button', {}, 'Unlink them')
  unlink.title = 'Remove every exit between these rooms, both ways'
  ;(unlink as HTMLButtonElement).disabled = !pairs.length
  unlink.onclick = () => change(() => rooms.forEach(r => { r.exits = r.exits.filter(e => !ids.has(e.to) || e.to === r.id) }))
  props.append(h('div', { class: 'row' }, link, unlink, del))
}

/** What Da'Maps calls a room when nobody has set it: Lich's map for a room Lich has, else its roof. */
function autoIndoor(r: DaMapRoom): { indoor: boolean; from: string } {
  const l = r.lich ?? lichOf.get(r.id)
  const lr = l != null ? lichDb?.get(l) : undefined
  if (lr) return { indoor: isIndoor(lr), from: `Lich room #${l}` }
  return { indoor: !!r.building, from: r.building ? 'it has a roof' : 'it has no roof' }
}
const inOut = (b: boolean) => b ? 'Indoor' : 'Outdoor'

/** Indoor / Outdoor for one or more rooms: Automatic, or set by hand. */
function insideSelect(rooms: DaMapRoom[]): HTMLSelectElement {
  const sel = h('select') as HTMLSelectElement
  const vals = new Set(rooms.map(r => r.indoor === undefined ? 'auto' : r.indoor ? 'in' : 'out'))
  if (rooms.length === 1) {
    const a = autoIndoor(rooms[0])
    sel.append(new Option(`Automatic: ${inOut(a.indoor)} (${a.from})`, 'auto'))
  } else sel.append(new Option('Automatic', 'auto'))
  sel.append(new Option('Indoor', 'in'), new Option('Outdoor', 'out'))
  if (vals.size > 1) { sel.append(new Option('(mixed)', '*')); sel.value = '*' } else sel.value = [...vals][0]
  sel.onchange = () => {
    if (sel.value === '*') return
    change(() => rooms.forEach(r => { if (sel.value === 'auto') delete r.indoor; else r.indoor = sel.value === 'in' }))
  }
  return sel
}

function renderRoomProps(r: DaMapRoom) {
  props.append(h('h2', {}, `Room #${r.id}`))
  for (const p of checkDamapIssues(map)) if (p.rooms.includes(r.id)) props.append(h('p', { class: 'warn' }, '⚠ ' + roomIssueText(p.text)))
  const title = textBox(r.title, v => { r.title = v }, { placeholder: 'e.g. The Crossing, Hodierna Way' })
  props.append(field('Title', title, 'The room title exactly as the game shows it, without the brackets'))
  props.append(field('Description', textBox(r.descriptions.join('\n'), v => { r.descriptions = v.split('\n').map(s => s.trim()).filter(Boolean) }, { area: true, rows: 5, placeholder: 'The room description, as the game shows it. If the room has more than one (day and night), put each on its own line.' })))
  props.append(h('h2', {}, 'Colour'))
  props.append(colorPicker(r.color, c => { if (c) r.color = c; else delete r.color }))
  props.append(h('h2', {}, 'Position'))
  props.append(field('X', numBox(r.x, v => { r.x = v! })))
  props.append(field('Y', numBox(r.y, v => { r.y = v! })))
  props.append(field('Floor', numBox(r.z, v => { r.z = v! }), '0 is the ground floor, 1 upstairs, -1 below'))
  props.append(h('h2', {}, 'Extra'))
  props.append(field('Other names', textBox((r.aliases ?? []).join('\n'), v => { const a = v.split('\n').map(s => s.trim()).filter(Boolean); if (a.length) r.aliases = a; else delete r.aliases }, { area: true, rows: 2, placeholder: 'One per line (optional)' }), 'Other names people search this room by, e.g. a shop\'s name'))
  props.append(field('Attach to Map', doorwayPicker(r), 'Attaches this square to another map: players click it to open that map'))
  const lichBox = numBox(r.lich, v => { if (v) r.lich = v; else delete r.lich }, { blankOk: true })
  lichBox.id = 'lich-input'
  lichBox.placeholder = lichOf.has(r.id) ? String(lichOf.get(r.id)) : ''
  props.append(field('Lich room #', lichBox, 'Leave blank: Da\'Maps finds the Lich room by itself (its number shows here in grey). Only type a number if it picks the wrong one.'))
  props.append(h('p', { id: 'lich-room', class: 'hint' }, lichRoomText(r)))
  const inside = insideSelect([r]); inside.id = 'inside-one'
  props.append(field('Indoor / Outdoor', inside, 'What Lichborne shows in the Room panel. Automatic uses Lich\'s map for a room Lich has, otherwise the roof. Pick Indoor or Outdoor if that\'s wrong.'))

  props.append(h('h2', {}, 'Picture'))
  const bchk = h('input', { type: 'checkbox' }) as HTMLInputElement
  bchk.checked = !!r.building
  bchk.onchange = () => change(() => { if (bchk.checked) r.building = buildingNameFor(r.title); else { delete r.building; delete r.raised } })
  props.append(h('label', { class: 'check', title: 'Put a roof on this room. Linked rooms with a roof share one roof.' }, bchk, ' Roof'))
  if (r.building) {
    const lvl = r.raised ?? 0
    const raise = h('button', { title: 'One storey up: this room gets its own roof, drawn standing on top of the roof it joins, and stays linked to it. Raise again for another storey.' }, 'Raise roof')
    ;(raise as HTMLButtonElement).disabled = lvl >= 9
    raise.onclick = () => change(() => { r.raised = Math.min(9, lvl + 1) })
    const lower = h('button', { title: 'One storey down; at the bottom it shares the roof of the rooms it joins' }, 'Lower roof')
    ;(lower as HTMLButtonElement).disabled = !lvl
    lower.onclick = () => change(() => { if (lvl > 1) r.raised = lvl - 1; else delete r.raised })
    props.append(h('div', { class: 'row' }, raise, lower), h('p', { class: 'hint' }, lvl ? `Roof raised ${lvl} storey${lvl === 1 ? '' : 's'}.` : 'Roof not raised.'))
  }
  const ns = neighbours(r)
  for (const o of ns) {
    const sel = surfaceSelect(surfaceBetween(r, o))
    sel.onchange = () => change(() => setSurfaceBetween(r, o, sel.value))
    props.append(field(`Path to #${o.id}`, sel, `${o.title || '(no title)'}: what the path between the two rooms is drawn as`))
  }

  props.append(h('h2', {}, `Exits (${r.exits.length})`))
  const table = h('table', { class: 'exits' })
  table.append(h('tr', {}, h('td', { class: 'way' }, 'Way'), h('td', {}, 'Command'), h('td', { class: 'go-to' }, 'To #'), h('td', { class: 'hid', title: 'Hidden: a real exit that isn\'t drawn as a line' }, '👁'), h('td', { class: 'del' })))
  r.exits.forEach((e, i) => {
    const way = h('select') as HTMLSelectElement
    way.innerHTML = EXIT_KINDS.map(k => `<option>${k}</option>`).join('')
    way.value = e.exit
    way.onchange = () => change(() => { if (e.move === e.exit || !e.move) e.move = way.value === 'go' || way.value === 'climb' ? `${way.value} ` : way.value; e.exit = way.value })
    const move = textBox(e.move, v => { e.move = v })
    const to = numBox(e.to, v => { e.to = v! })
    const t = byId.get(e.to)
    to.title = t ? `#${t.id} ${t.title || '(no title)'}${t.z !== r.z ? ` (${floorName(t.z)})` : ''}` : e.to === 0 ? '0: leads somewhere not on this map' : 'No room with this number on the map'
    if (!t && e.to !== 0) to.style.borderColor = 'var(--danger)'
    const hid = h('input', { type: 'checkbox', title: 'Hidden: a real exit that isn\'t drawn as a line' }) as HTMLInputElement
    hid.checked = !!e.hidden
    hid.onchange = () => change(() => { if (hid.checked) e.hidden = true; else delete e.hidden })
    const del = h('button', { class: 'small danger', title: 'Remove this exit' }, '✕')
    del.onclick = () => change(() => { r.exits.splice(i, 1) })
    table.append(h('tr', {}, h('td', { class: 'way' }, way), h('td', {}, move), h('td', { class: 'go-to' }, to), h('td', { class: 'hid' }, hid), h('td', { class: 'del' }, del)))
  })
  props.append(table)
  const add = h('button', { class: 'small' }, '+ Add exit')
  add.onclick = () => change(() => { r.exits.push({ to: r.id, exit: 'go', move: 'go ' }) })
  props.append(h('p', { class: 'hint' }, 'The Link tool adds exits for you. Use this table for doors and other commands (“go door”, “climb ladder”). To # 0 means the exit leads somewhere not on this map.'))
  const del = h('button', { class: 'danger' }, 'Delete room')
  del.onclick = () => deleteSelection()
  props.append(h('div', { class: 'row' }, add, del))
  if (!r.title) setTimeout(() => title.focus())
}

// ── Edits ───────────────────────────────────────────────────────────────────

function addRoom(x: number, y: number): DaMapRoom {
  const r: DaMapRoom = { id: nextId(), x, y, z: floor, title: '', descriptions: [], exits: [] }
  map.rooms.push(r)
  byId.set(r.id, r)
  return r
}
function addLink(a: DaMapRoom, b: DaMapRoom, oneWay: boolean) {
  if (a.id === b.id) return
  const dir = a.z !== b.z ? (b.z > a.z ? 'up' : 'down') : directionBetween(a.x, a.y, b.x, b.y)
  const add = (from: DaMapRoom, to: DaMapRoom, exit: string) => {
    if (from.exits.some(e => e.to === to.id)) return
    const move = exit === 'go' ? 'go ' : exit
    const ex: DaMapExit = { to: to.id, exit, move }
    if (linkSurface) ex.surface = linkSurface
    from.exits.push(ex)
  }
  add(a, b, dir)
  if (!oneWay) add(b, a, oppositeExit(dir) ?? 'go')
}
function deleteSelection() {
  if (selMat != null) { const i = selMat; selMat = null; change(() => { map.materials!.splice(i, 1); if (!map.materials!.length) delete map.materials }); return }
  if (selLabel != null) { const i = selLabel; selLabel = null; change(() => { map.labels.splice(i, 1) }); return }
  if (!selRooms.size && !selLabels.size) return
  const gone = new Set(selRooms), goneL = new Set(selLabels)
  selRooms = new Set(); selLabels = new Set()
  change(() => {
    if (goneL.size) map.labels = map.labels.filter((_, i) => !goneL.has(i))
    map.rooms = map.rooms.filter(r => !gone.has(r.id))
    for (const r of map.rooms) r.exits = r.exits.filter(e => !gone.has(e.to))
  })
}
function nudge(dx: number, dy: number) {
  if (selMat != null) { const t = map.materials![selMat]; change(() => { t.x += dx; t.y += dy }); return }
  if (selLabel != null) { const l = map.labels[selLabel]; change(() => { l.x += dx; l.y += dy }); return }
  if (!selRooms.size && !selLabels.size) return
  change(() => {
    for (const id of selRooms) { const r = byId.get(id)!; r.x += dx; r.y += dy }
    for (const i of selLabels) { const l = map.labels[i]; l.x += dx; l.y += dy }
  })
}
function select(ids: Iterable<number>, label: number | null = null, labels: Iterable<number> = []) {
  selRooms = new Set(ids)
  selLabel = label
  selLabels = new Set(labels)
  selMat = null
  render(); renderProps()
}

// ── Mouse ───────────────────────────────────────────────────────────────────

type Drag =
  | { kind: 'pan'; sx: number; sy: number; tx: number; ty: number }
  // `unselect`: in Room mode, a plain click on an already-selected room lets it go (unless it's dragged)
  | { kind: 'move'; start: { x: number; y: number }; orig: Map<number, { x: number; y: number }>; origL: Map<number, { x: number; y: number }>; before: string; moved: boolean; unselect?: number; only?: number; onlyLabel?: number }
  | { kind: 'label'; i: number; start: { x: number; y: number }; orig: { x: number; y: number }; before: string; moved: boolean }
  | { kind: 'box'; start: { x: number; y: number }; add: boolean }
  | { kind: 'link'; from: number }
  | { kind: 'mat'; i: number; how: 'move' | 'scale' | 'rot'; start: { x: number; y: number }; orig: DaMapMaterial; before: string; moved: boolean }
let drag: Drag | null = null
let spaceDown = false

function hitRoom(t: EventTarget | null): number | null {
  const g = (t as Element | null)?.closest?.('[data-room]')
  return g ? Number(g.getAttribute('data-room')) : null
}
function hitLabel(t: EventTarget | null): number | null {
  const g = (t as Element | null)?.closest?.('[data-label]')
  return g ? Number(g.getAttribute('data-label')) : null
}

svg.addEventListener('contextmenu', e => e.preventDefault())
svg.addEventListener('mousedown', e => {
  ;(document.activeElement as HTMLElement | null)?.blur?.()
  const w = toWorld(e.clientX, e.clientY)
  if (e.button === 1 || e.button === 2 || (e.button === 0 && spaceDown)) {
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, tx: view.tx, ty: view.ty }
    svg.classList.add('panning')
    e.preventDefault()
    return
  }
  if (e.button !== 0) return
  const room = hitRoom(e.target)
  const label = hitLabel(e.target)
  // a material picked in the Materials panel: this click puts it down
  if (placing) { placeMaterial(placing, w.x, w.y, e.shiftKey); return }
  // the selected material's handles sit on top of everything
  const handle = (e.target as Element | null)?.closest?.('[data-handle]')?.getAttribute('data-handle')
  if (handle && selMat != null && map.materials?.[selMat]) {
    const t = map.materials[selMat]
    drag = { kind: 'mat', i: selMat, how: handle === 'rot' ? 'rot' : 'scale', start: w, orig: { ...t }, before: snapshot(), moved: false }
    return
  }

  if (tool === 'link') {
    if (room != null) drag = { kind: 'link', from: room }
    return
  }
  if (tool === 'label' && label == null && room == null) {
    change(() => { map.labels.push({ text: 'Place name', x: snap(w.x, e.altKey), y: snap(w.y, e.altKey), z: floor }) }, { props: false })
    select([], map.labels.length - 1)
    return
  }
  if (tool === 'room' && room == null && label == null) {
    const prev = selRooms.size === 1 ? byId.get([...selRooms][0]) : undefined
    let made: DaMapRoom | null = null
    change(() => {
      made = addRoom(snap(w.x, e.altKey), snap(w.y, e.altKey))
      if (e.shiftKey && prev) addLink(prev, made, false)
    }, { props: false })
    if (made) select([(made as DaMapRoom).id])
    return
  }
  // select tool (and clicks on existing things with the other tools)
  if (label != null) {
    // Shift/Ctrl-click adds a place name to (or takes it out of) the selection
    if (e.shiftKey || e.ctrlKey) {
      const ls = new Set(selLabels)
      if (selLabel != null) ls.add(selLabel)
      if (ls.has(label)) ls.delete(label); else ls.add(label)
      select(selRooms, null, ls)
      if (!ls.has(label)) return
      drag = moveDrag(w)
      return
    }
    // part of a group: dragging moves the whole group; a plain click keeps just this name
    if (selLabels.has(label) && (selRooms.size || selLabels.size > 1)) { drag = { ...moveDrag(w), onlyLabel: label }; return }
    select([], label)
    const l = map.labels[label]
    drag = { kind: 'label', i: label, start: w, orig: { x: l.x, y: l.y }, before: snapshot(), moved: false }
    return
  }
  if (room != null) {
    // a plain click (no drag) on a room that's already selected: with several
    // selected, keep only that one; in Room mode with just it selected, let it go.
    // Dragging still moves the whole selection.
    const plain = !e.shiftKey && !e.ctrlKey && selRooms.has(room)
    const only = plain && selRooms.size > 1 ? room : undefined
    const unselect = plain && tool === 'room' && selRooms.size === 1 ? room : undefined
    if (e.shiftKey || e.ctrlKey) {
      const s = new Set(selRooms)
      if (s.has(room)) s.delete(room); else s.add(room)
      const ls = new Set(selLabels)
      if (selLabel != null) ls.add(selLabel)
      select(s, null, ls)
      if (!s.has(room)) return
    } else if (!selRooms.has(room)) select([room])
    drag = { ...moveDrag(w), unselect, only }
    return
  }
  // a placed material (Select tool only; Shift-drag over one still draws a selection box)
  const mat = tool === 'select' && !e.shiftKey ? hitMat(e.target) : null
  if (mat != null) {
    if (selMat !== mat) selectMat(mat)
    drag = { kind: 'mat', i: mat, how: 'move', start: w, orig: { ...map.materials![mat] }, before: snapshot(), moved: false }
    return
  }
  drag = { kind: 'box', start: w, add: e.shiftKey || e.ctrlKey }
  if (!drag.add && (selRooms.size || selLabels.size || selLabel != null || selMat != null)) select([])
})

/** Start dragging everything selected: the rooms and any place names with them. */
function moveDrag(w: { x: number; y: number }): Drag & { kind: 'move' } {
  const orig = new Map([...selRooms].map(id => { const r = byId.get(id)!; return [id, { x: r.x, y: r.y }] as const }))
  const origL = new Map([...selLabels].map(i => [i, { x: map.labels[i].x, y: map.labels[i].y }] as const))
  return { kind: 'move', start: w, orig, origL, before: snapshot(), moved: false }
}

window.addEventListener('mousemove', e => {
  const w = toWorld(e.clientX, e.clientY)
  pointerWorld = w
  if (!drag) { updateStatus(); return }
  if (drag.kind === 'pan') {
    view.tx = drag.tx + e.clientX - drag.sx
    view.ty = drag.ty + e.clientY - drag.sy
    applyView()
  } else if (drag.kind === 'move') {
    const dx = w.x - drag.start.x, dy = w.y - drag.start.y
    if (!drag.moved && Math.hypot(dx, dy) * view.s < 3) return
    drag.moved = true
    // snap the first room (or place name) of the selection; the others keep their offsets
    const first = (drag.orig.values().next().value ?? drag.origL.values().next().value)!
    const sx = snap(first.x + dx, e.altKey) - first.x, sy = snap(first.y + dy, e.altKey) - first.y
    for (const [id, o] of drag.orig) { const r = byId.get(id); if (r) { r.x = o.x + sx; r.y = o.y + sy } }
    for (const [i, o] of drag.origL) { const l = map.labels[i]; if (l) { l.x = o.x + sx; l.y = o.y + sy } }
    render()
  } else if (drag.kind === 'label') {
    const dx = w.x - drag.start.x, dy = w.y - drag.start.y
    if (!drag.moved && Math.hypot(dx, dy) * view.s < 3) return
    drag.moved = true
    const l = map.labels[drag.i]
    l.x = snap(drag.orig.x + dx, e.altKey); l.y = snap(drag.orig.y + dy, e.altKey)
    render()
  } else if (drag.kind === 'mat') {
    const d = drag, t = map.materials![d.i], o = d.orig
    if (!d.moved) {
      if (Math.hypot(w.x - d.start.x, w.y - d.start.y) * view.s < 3) return
      d.moved = true
    }
    if (d.how === 'move') {
      t.x = Math.round((o.x + w.x - d.start.x) * 2) / 2; t.y = Math.round((o.y + w.y - d.start.y) * 2) / 2
    } else if (d.how === 'scale') {
      const r0 = Math.hypot(d.start.x - o.x, d.start.y - o.y) || 1
      const sc = Math.min(20, Math.max(0.05, (o.scale ?? 1) * Math.hypot(w.x - o.x, w.y - o.y) / r0))
      const r = Math.round(sc * 100) / 100
      t.scale = r === 1 ? undefined : r
    } else {
      let a = Math.atan2(w.y - o.y, w.x - o.x) * 180 / Math.PI + 90
      a = e.altKey ? Math.round(a) : Math.round(a / 15) * 15
      a = ((a % 360) + 360) % 360
      t.rot = a || undefined
    }
    redrawMat(d.i)
  } else if (drag.kind === 'box') {
    const x = Math.min(drag.start.x, w.x), y = Math.min(drag.start.y, w.y)
    gUi.innerHTML = `<rect class="box" x="${x}" y="${y}" width="${Math.abs(w.x - drag.start.x)}" height="${Math.abs(w.y - drag.start.y)}"/>`
  } else if (drag.kind === 'link') {
    const a = byId.get(drag.from)!
    gUi.innerHTML = `<line class="rubber" x1="${a.x}" y1="${a.y}" x2="${w.x}" y2="${w.y}"/>`
  }
  updateStatus()
})

window.addEventListener('mouseup', e => {
  if (!drag) return
  const d = drag
  drag = null
  svg.classList.remove('panning')
  gUi.innerHTML = ''
  const w = toWorld(e.clientX, e.clientY)
  if (d.kind === 'move' && !d.moved && d.onlyLabel != null) {
    select([], d.onlyLabel)
  } else if (d.kind === 'move' && !d.moved && d.only != null) {
    select([d.only])
  } else if (d.kind === 'move' && !d.moved && d.unselect != null) {
    select([...selRooms].filter(id => id !== d.unselect), null, selLabels)
  } else if (d.kind === 'mat') {
    if (d.moved && snapshot() !== d.before) { pushUndo(d.before); markDirty() }
    drawMaterials(); renderProps()
  } else if ((d.kind === 'move' || d.kind === 'label') && d.moved) {
    if (snapshot() !== d.before) { pushUndo(d.before); markDirty() }
    renderProps()
  } else if (d.kind === 'box') {
    const x1 = Math.min(d.start.x, w.x), x2 = Math.max(d.start.x, w.x), y1 = Math.min(d.start.y, w.y), y2 = Math.max(d.start.y, w.y)
    if ((x2 - x1) * view.s < 3 && (y2 - y1) * view.s < 3) return
    const inBox = map.rooms.filter(r => r.z === floor && r.x >= x1 && r.x <= x2 && r.y >= y1 && r.y <= y2).map(r => r.id)
    // place names the box touches come along too (any part of the words)
    const inBoxL = [...svg.querySelectorAll<SVGGraphicsElement>('.lbl[data-label] text')].filter(t => {
      const b = t.getBBox()
      return b.x <= x2 && b.x + b.width >= x1 && b.y <= y2 && b.y + b.height >= y1
    }).map(t => Number(t.closest('.lbl')!.getAttribute('data-label')))
    if (!d.add && !inBox.length && inBoxL.length === 1) select([], inBoxL[0])
    else select(d.add ? [...selRooms, ...inBox] : inBox, null, d.add ? [...selLabels, ...(selLabel != null ? [selLabel] : []), ...inBoxL] : inBoxL)
  } else if (d.kind === 'link') {
    const target = hitRoom(document.elementFromPoint(e.clientX, e.clientY))
    if (target != null && target !== d.from) {
      const a = byId.get(d.from)!, b = byId.get(target)!
      if (e.ctrlKey || e.metaKey) {
        // Ctrl-drag unlinks: removes the exits between the two, both ways
        change(() => { a.exits = a.exits.filter(x => x.to !== b.id); b.exits = b.exits.filter(x => x.to !== a.id) }, { props: false })
      } else change(() => addLink(a, b, e.shiftKey), { props: false })
      select([target])
    }
  }
})

svg.addEventListener('wheel', e => {
  e.preventDefault()
  const r = svg.getBoundingClientRect()
  const px = e.clientX - r.left, py = e.clientY - r.top
  const k = Math.pow(1.0015, -e.deltaY)
  const s = Math.max(0.2, Math.min(20, view.s * k))
  view.tx = px - (px - view.tx) * (s / view.s)
  view.ty = py - (py - view.ty) * (s / view.s)
  view.s = s
  applyView(); updateStatus(); drawMatHandles()
}, { passive: false })

// ── Keyboard ────────────────────────────────────────────────────────────────

function setTool(t: Tool) {
  tool = t
  if (placing) setPlacing(null)
  for (const b of document.querySelectorAll<HTMLButtonElement>('#tools button')) b.classList.toggle('on', b.dataset.tool === t)
  svg.className.baseVal = `tool-${t}`
}
const typing = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('input, textarea, select')
/** A text box with something in it (Delete would edit that text). */
function hasTextToDelete(t: EventTarget | null): boolean {
  const el = t as HTMLInputElement | HTMLTextAreaElement | null
  if (!el || !(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)) return false
  if (el instanceof HTMLInputElement && ['checkbox', 'radio', 'button', 'color', 'range'].includes(el.type)) return false
  return el.value !== ''
}

window.addEventListener('keydown', e => {
  const ctrl = e.ctrlKey || e.metaKey
  if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); save(e.shiftKey); return }
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); findBox.focus(); findBox.select(); return }
  // Delete still deletes the selection from a box with nothing in it to
  // delete: an empty text box (a new room's Title has the cursor), a list or
  // a tick-box. Backspace only ever edits text.
  if (e.key === 'Delete' && !hasTextToDelete(e.target) && (selRooms.size || selLabels.size || selLabel != null || selMat != null)) {
    e.preventDefault(); (e.target as HTMLElement | null)?.blur?.(); deleteSelection(); return
  }
  if (typing(e.target)) { if (e.key === 'Escape') (e.target as HTMLElement).blur(); return }
  if (ctrl && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return }
  if (ctrl && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return }
  if (ctrl && e.key.toLowerCase() === 'd' && selMat != null) { e.preventDefault(); const t = map.materials![selMat]; change(() => { map.materials!.push({ ...t, x: t.x + 10, y: t.y + 10 }) }, { props: false }); selectMat(map.materials!.length - 1); return }
  if (ctrl && e.key.toLowerCase() === 'c' && selMat != null && !window.getSelection()?.toString()) {
    e.preventDefault()
    copiedMat = { ...map.materials![selMat] }
    status.textContent = `Copied ${materialInfo(copiedMat.item)?.name ?? 'the material'}. Ctrl+V pastes it where the pointer is, the same size and turn.`
    return
  }
  if (ctrl && e.key.toLowerCase() === 'v' && copiedMat) {
    e.preventDefault()
    const t: DaMapMaterial = { ...copiedMat, x: Math.round(pointerWorld.x * 2) / 2, y: Math.round(pointerWorld.y * 2) / 2, z: floor }
    change(() => { (map.materials ??= []).push(t) }, { props: false })
    selectMat(map.materials!.length - 1)
    return
  }
  if (ctrl && e.key.toLowerCase() === 'a') { e.preventDefault(); select(map.rooms.filter(r => r.z === floor).map(r => r.id)); return }
  if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); openMap(); return }
  if (ctrl && e.key.toLowerCase() === 'n') { e.preventDefault(); newMap(); return }
  if (ctrl) return
  const step = (snapStep() || 1) * (e.shiftKey ? 5 : 1)
  switch (e.key) {
    case ' ': spaceDown = true; e.preventDefault(); break
    case 'v': case 'V': setTool('select'); break
    case 'r': case 'R': setTool('room'); break
    case 'l': case 'L': setTool('link'); break
    case 't': case 'T': setTool('label'); break
    case 'f': case 'F': fit(); updateStatus(); break
    case 'p': case 'P': toggleArt(); break
    case 'Delete': case 'Backspace': deleteSelection(); break
    case 'Escape': if (placing) setPlacing(null); else select([]); break
    case '[': case ']':
      if (selMat != null) { const t = map.materials![selMat]; change(() => { const r = ((((t.rot ?? 0) + (e.key === ']' ? 15 : -15)) % 360) + 360) % 360; t.rot = r || undefined }) }
      break
    case 'm': case 'M': toggleMaterials(); break
    case 'ArrowLeft': e.preventDefault(); nudge(-step, 0); break
    case 'ArrowRight': e.preventDefault(); nudge(step, 0); break
    case 'ArrowUp': e.preventDefault(); nudge(0, -step); break
    case 'ArrowDown': e.preventDefault(); nudge(0, step); break
    case 'PageUp': changeFloor(+1); break
    case 'PageDown': changeFloor(-1); break
  }
})
window.addEventListener('keyup', e => { if (e.key === ' ') spaceDown = false })

function changeFloor(dir: number) {
  const fl = floors()
  const i = fl.indexOf(floor)
  const next = fl[i - dir]
  if (next == null) return
  floor = next
  select([])
  bringFloorIntoView()
}

// ── Files ───────────────────────────────────────────────────────────────────

/** Ask about unsaved changes. True when it's fine to go on. */
async function okToDiscard(): Promise<boolean> {
  if (!dirty) return true
  const c = await api.confirm('This map has changes you haven\'t saved.', 'Save them first?')
  if (c === 2) return false
  if (c === 0) return await save(false)
  return true
}
function load(m: DaMapFile, path: string | null) {
  map = m
  filePath = path
  past = []; future = []
  selRooms = new Set(); selLabel = null; selLabels = new Set(); selMat = null
  extraFloors.clear()
  const fl = floors()
  floor = fl.includes(0) || !m.rooms.length ? 0 : m.rooms[0].z
  markDirty(false)
  updateButtons()
  render(); renderProps()
  requestAnimationFrame(() => { fit(); updateStatus() })
}
async function newMap() {
  if (!(await okToDiscard())) return
  load(emptyDamap(), null)
  setTool('room')
}
async function openMap() {
  if (!(await okToDiscard())) return
  const f = await api.open()
  if (!f) return
  await refreshMapIndex()
  try { load(parseDamap(f.text), f.path) }
  catch (err) { alert(`Couldn't open that map:\n\n${(err as Error).message}`) }
}
async function openPath(p: string) {
  if (!(await okToDiscard())) return
  const text = await api.reopen(p)
  if (text == null) { alert('That map couldn\'t be opened.'); return }
  try { load(parseDamap(text), p) } catch (err) { alert(`Couldn't open that map:\n\n${(err as Error).message}`) }
}
async function importGenie() {
  if (!(await okToDiscard())) return
  const f = await api.importGenie()
  if (!f) return
  try {
    const m = zoneToDamap(readGenieXml(f.text, f.name))
    if (!m.rooms.length) { alert('That file has no rooms in it. Is it a Genie map?'); return }
    load(m, null)
    markDirty(true)
  } catch (err) { alert(`Couldn't read that Genie map:\n\n${(err as Error).message}`) }
}
/** A short note at the bottom middle of the window that fades away by itself. */
let toastTimer = 0
function toast(text: string, sub = '') {
  const el = $('#toast')
  el.replaceChildren(h('b', {}, text), ...(sub ? [h('span', {}, sub)] : []))
  el.classList.remove('gone')
  el.hidden = false
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { el.classList.add('gone') }, 2200)
}

/** A map's hidden link key (map.file) must be its own: a new map, or one saved
 *  as a copy, gets one made from its name if another map in the folder has it. */
function uniqueLinkKey(own: string | null) {
  const taken = (k: string) => mapIndex.some(e => e.path !== own && e.links.some(l => l.toLowerCase() === k.toLowerCase()))
  if (!taken(map.file)) return
  const slug = (map.name || 'Map').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '') || 'Map'
  let k = `DaMap_${slug}.xml`
  for (let i = 2; taken(k); i++) k = `DaMap_${slug}_${i}.xml`
  map.file = k
}

/** File → Save as Genie map: the map alone as a Genie client .xml (no pictures). */
async function saveGenie() {
  try {
    const suggested = /\.xml$/i.test(map.file) ? map.file : `${artStem()}.xml`
    const p = await api.saveGenie(damapToGenieXml(map), suggested)
    if (p) toast('Saved as a Genie map', p.split(/[\\/]/).pop() ?? '')
  } catch (err) { alert(`Couldn't save the Genie map: ${(err as Error).message}`) }
}

async function save(saveAs: boolean): Promise<boolean> {
  ;(document.activeElement as HTMLElement | null)?.blur?.()
  const suggested = (map.name || map.file.replace(/\.xml$/i, '') || 'Map').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_') + '.damap'
  try {
    uniqueLinkKey(saveAs ? null : filePath)
    const text = stringifyDamap(map)
    const p = await api.save(saveAs ? null : filePath, text, suggested)
    if (!p) return false
    filePath = p
    markDirty(false)
    await refreshMapIndex()
    const probs = checkDamap(map)
    status.textContent = probs.length ? `Saved. Worth a look: ${probs.join('; ')}` : `Saved ${p}`
    // saving doesn't paint the picture: say so when it's missing or older than the map
    const stale = floors().some(z => floorHasArt(map, z) && ['none', 'old', 'painted'].includes(pictureState(z)))
      || (map.art ?? []).some(a => a.stamp && !floorHasArt(map, a.z))
    toast(`✓ ${map.name || 'Map'} saved`, (p.split(/[\\/]/).pop() ?? '') + (stale && brushes ? ' · painting the picture…' : ''))
    renderProps()
    // and the picture follows (unless this save is Make picture's own)
    if (stale && !makingPictures) autoPictures(text, p)
    return true
  } catch (err) { alert(`Couldn't save:\n\n${(err as Error).message}`); return false }
}

api.onMenu(async a => {
  switch (a) {
    case 'new': return newMap()
    case 'open': return openMap()
    case 'import': return importGenie()
    case 'save': return save(false)
    case 'make-picture': return makePictures()
    case 'save-as': return save(true)
    case 'save-genie': return saveGenie()
    case 'save-then-close': if (await save(false)) api.closeNow(); return
    case 'undo': return undo()
    case 'redo': return redo()
    case 'select-all': return select(map.rooms.filter(r => r.z === floor).map(r => r.id))
    case 'delete': return deleteSelection()
    case 'fit': fit(); return updateStatus()
    case 'help': $('#help').hidden = false; return
    case 'light': return toggleLight()
    case 'lich-numbers': return toggleLichNumbers()
    case 'lich-reload': return loadLich()
    case 'preview': return sendPreview()
  }
})

// ── Toolbar ─────────────────────────────────────────────────────────────────

for (const b of document.querySelectorAll<HTMLButtonElement>('#tools button')) b.onclick = () => setTool(b.dataset.tool as Tool)
;($('#floor') as HTMLSelectElement).onchange = e => { floor = Number((e.target as HTMLSelectElement).value); select([]); bringFloorIntoView() }
$('#floor-add').onclick = () => { const top = Math.max(...floors()); extraFloors.add(top + 1); floor = top + 1; select([]) }
$('#fit').onclick = () => { fit(); updateStatus() }
$('#art-toggle').onclick = toggleArt
$('#materials-btn').onclick = () => toggleMaterials()
$('#make-picture').onclick = () => { makePictures() }
window.addEventListener('resize', () => scheduleArt(140))
{
  const sel = $('#link-surface') as HTMLSelectElement
  sel.append(new Option('plain link', ''))
  for (const [id, name] of SURFACES) sel.append(new Option(name, id))
  sel.value = linkSurface = localStorage.getItem('damaps-editor.link-surface') ?? ''
  sel.onchange = () => { linkSurface = sel.value; localStorage.setItem('damaps-editor.link-surface', linkSurface) }
}
$('#undo').onclick = undo
$('#redo').onclick = redo
$('#save').onclick = () => save(false)
const HELP_KEY = 'damaps-editor.hideHelp'
$('#help-close').onclick = () => {
  $('#help').hidden = true
  if (($('#help-hide') as HTMLInputElement).checked) localStorage.setItem(HELP_KEY, '1'); else localStorage.removeItem(HELP_KEY)
}
$('#latest').onclick = () => api.getLatest()
$('#preview').onclick = () => api.openPreview()
api.onStatus(t => { if (t) status.textContent = t; else updateStatus() })
// The open map was among those just updated from GitHub: reload it, unless
// there are unsaved changes (then say so and leave them alone).
api.onMapsUpdated(async ({ written: paths, renamed }) => {
  // the open map was renamed to its official name: follow it, so saving doesn't recreate the old file
  const ren = filePath ? renamed.find(([a]) => a.toLowerCase() === filePath!.toLowerCase()) : undefined
  if (ren) { filePath = ren[1]; updateStatus() }
  await refreshMapIndex(); renderProps()
  if (!filePath || !paths.some(p => p.toLowerCase() === filePath!.toLowerCase())) return
  if (dirty) { alert('The map you have open was just updated from GitHub. Your unsaved changes are still here; saving will replace the update with your version.'); return }
  const text = await api.reopen(filePath)
  if (text) try { load(parseDamap(text), filePath) } catch { /* keep what's on screen */ }
})
new ResizeObserver(() => updateStatus()).observe(svg)

setTool('select')
refreshMapIndex().then(() => { render(); renderProps() })
api.setMenuCheck('lich-numbers', showLich)
loadLich()
load(emptyDamap(), null)
setTool('select')
// the help opens at start unless "Don't show this again" was ticked; Help → How to use the editor always opens it
;($('#help-hide') as HTMLInputElement).checked = localStorage.getItem(HELP_KEY) === '1'
$('#help').hidden = localStorage.getItem(HELP_KEY) === '1'
