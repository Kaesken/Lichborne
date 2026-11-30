// DaMaps Editor — paints a floor's picture from the map itself.
//
// Links with a surface (Road, Dirt path, Bridge, River) become smooth strips
// drawn with Kaesken's Clip Studio brushes (brushes/, 32 px per map unit, the
// strip running along the image's long side). Rooms with a roof (`building`)
// that are linked share ONE roof: joined into one shape and roofed together,
// with the ridge following the rooms. Raised rooms (an upper storey) get
// their own roof, drawn on top.
//
// Drawn with the 2D canvas, so the editor's live preview and the exported
// picture are the same pixels at different sizes. Nothing here knows about the
// editor's state; it only reads the map.
//
// The picture is transparent where nothing is drawn, so the map's own
// background shows through it. Order, bottom to top: materials that lie under
// the roads (water, plazas, docks, cemeteries), river, dirt paths, roads,
// bridges, trees and market stalls, roofs, then ships and airships.
// Within a kind, short pieces go first, so a side street that ends in a main
// road tucks under it rather than drawing across it.

import { type DaMapFile, type DaMapRoom, type DaMapMaterial } from '../../damaps/damapFormat'
import { MATERIALS, MATERIAL_PX, materialInfo, type MaterialLayer } from './materials'

/** The palette from the brush pack's palette.txt ("night town"). */
const GROUND = '#0B0C0E'
const ROOF_EDGE = '#2C2F36'
const ROOF_RIDGE = '#30343B'
const BRUSH_PX = 32                 // the brush images' pixels per map unit

export interface Brushes {
  road: CanvasImageSource; dirt: CanvasImageSource; bridge: CanvasImageSource; river: CanvasImageSource
  bridgeStone: CanvasImageSource; roofTiles: CanvasImageSource; grain: CanvasImageSource
  /** the materials' images (materials.ts), by item id; one that failed to load is missing */
  materials: Map<string, HTMLImageElement>
  /** settles when every material image has loaded (or failed): await it before painting a picture to keep */
  materialsLoaded: Promise<void>
}
type Strip = 'road' | 'dirt' | 'bridge' | 'river'
/** How wide each strip is, in map units (a room is 8). */
const WIDTH: Record<Strip, number> = { river: 7, dirt: 7, road: 7, bridge: 7 }
const ORDER: string[] = ['river', 'dirt', 'road', 'bridge', 'bridge-stone']

/** Load the brush images (from the editor's brushes/ folder), turned so every strip runs top to bottom. */
export async function loadBrushes(base = 'brushes/', materialBase = 'materials/'): Promise<Brushes> {
  const load = (url: string) => new Promise<HTMLImageElement>((ok, bad) => {
    const i = new Image()
    i.onload = () => ok(i); i.onerror = () => bad(new Error(`${url} didn't load`))
    i.src = url
  })
  const img = (f: string) => load(base + f)
  const upright = (i: HTMLImageElement): CanvasImageSource => {
    if (i.naturalHeight >= i.naturalWidth) return i
    const c = document.createElement('canvas')
    c.width = i.naturalHeight; c.height = i.naturalWidth
    const g = c.getContext('2d')!
    g.translate(c.width, 0); g.rotate(Math.PI / 2); g.drawImage(i, 0, 0)
    return c
  }
  const [road, dirt, bridge, river, bridgeStone, roofTiles, grain] = await Promise.all(
    ['road.png', 'dirt.png', 'bridge.png', 'river.png', 'bridge-stone.png', 'roof-tiles.png', 'grain.png'].map(img))
  // the materials load in the background, so the brushes (and the picture) don't wait for them;
  // one that won't load is left out (and not painted) rather than stopping the rest
  const materials = new Map<string, HTMLImageElement>()
  const materialsLoaded = Promise.all(MATERIALS.flatMap(g => g.items).map(it =>
    load(`${materialBase}${it.id}.png`).then(i => { materials.set(it.id, i) }, err => console.error(err)))).then(() => {})
  return { road: upright(road), dirt: upright(dirt), bridge: upright(bridge), river: upright(river), bridgeStone, roofTiles, grain, materials, materialsLoaded }
}

const sizeOf = (s: CanvasImageSource) => {
  const o = s as { naturalWidth?: number; width: number; naturalHeight?: number; height: number }
  return { w: o.naturalWidth || o.width, h: o.naturalHeight || o.height }
}

/** Whether a floor has anything to paint. */
export function floorHasArt(m: DaMapFile, z: number): boolean {
  return m.rooms.some(r => r.z === z && (r.building || r.exits.some(e => e.surface)))
    || !!m.materials?.some(t => t.z === z && materialInfo(t.item))
}

/** Whether a floor has paths with a surface / roofs (the editor paints those as two pictures). */
export function floorHasPaths(m: DaMapFile, z: number): boolean {
  return m.rooms.some(r => r.z === z && r.exits.some(e => e.surface))
}
export function floorHasRoofs(m: DaMapFile, z: number): boolean {
  return m.rooms.some(r => r.z === z && r.building)
}

/** A placed material's four corners, in map units (it can be turned). */
export function materialCorners(t: DaMapMaterial): { x: number; y: number }[] {
  const info = materialInfo(t.item)
  if (!info) return [{ x: t.x, y: t.y }]
  const sc = t.scale ?? 1
  const hw = info.w / MATERIAL_PX * sc / 2, hh = info.h / MATERIAL_PX * sc / 2
  const a = (t.rot ?? 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([dx, dy]) => ({ x: t.x + dx * c - dy * s, y: t.y + dx * s + dy * c }))
}

/** The area a floor's picture covers, in map units: every room and place name, with a margin. */
export function floorBounds(m: DaMapFile, z: number, margin = 30) {
  const xs: number[] = [], ys: number[] = []
  for (const r of m.rooms) if (r.z === z) { xs.push(r.x); ys.push(r.y) }
  for (const l of m.labels) if (l.z === z) { xs.push(l.x); ys.push(l.y) }
  // materials can reach past the rooms (a lake at the edge of town)
  for (const t of m.materials ?? []) if (t.z === z) for (const c of materialCorners(t)) { xs.push(c.x - margin + 2); ys.push(c.y - margin + 2); xs.push(c.x + margin - 2); ys.push(c.y + margin - 2) }
  if (!xs.length) return null
  const x = Math.floor(Math.min(...xs) - margin), y = Math.floor(Math.min(...ys) - margin)
  return { x, y, w: Math.ceil(Math.max(...xs) + margin) - x, h: Math.ceil(Math.max(...ys) + margin) - y }
}

interface Paint { g: CanvasRenderingContext2D; s: number; ox: number; oy: number }
/** Whether anything drawn around these rooms (within `pad` map units) lands on the canvas.
 *  The editor paints just the part of the map on screen, so most of a big map is skipped. */
function onCanvas(p: Paint, rooms: { x: number; y: number }[], pad: number): boolean {
  const x0 = p.ox - pad, y0 = p.oy - pad, x1 = p.ox + p.g.canvas.width / p.s + pad, y1 = p.oy + p.g.canvas.height / p.s + pad
  let ax = Infinity, ay = Infinity, bx = -Infinity, by = -Infinity
  for (const r of rooms) { if (r.x < ax) ax = r.x; if (r.x > bx) bx = r.x; if (r.y < ay) ay = r.y; if (r.y > by) by = r.y }
  return bx >= x0 && ax <= x1 && by >= y0 && ay <= y1
}
const px = (p: Paint, x: number, y: number): [number, number] => [(x - p.ox) * p.s, (y - p.oy) * p.s]

/**
 * Paint floor `z` into `g`. The canvas's top-left is map point (ox, oy) and it
 * has `scale` pixels per map unit. The picture is transparent where nothing
 * is drawn; `ground: true` fills the background (with a little grain) instead.
 */
export function paintFloor(g: CanvasRenderingContext2D, m: DaMapFile, z: number, b: Brushes,
  opts: { ox: number; oy: number; scale: number; ground?: boolean; parts?: 'all' | 'paths' | 'roofs' }) {
  const parts = opts.parts ?? 'all'
  const p: Paint = { g, s: opts.scale, ox: opts.ox, oy: opts.oy }
  const { width: W, height: H } = g.canvas
  g.save()
  g.imageSmoothingQuality = 'high'
  if (opts.ground === true) {
    g.fillStyle = GROUND
    g.fillRect(0, 0, W, H)
    // a whisper of grain keeps big dark areas from looking flat (palette.txt)
    const grain = g.createPattern(b.grain, 'repeat')
    if (grain) {
      grain.setTransform(new DOMMatrix().scaleSelf(opts.scale / BRUSH_PX * 2))
      g.globalAlpha = 0.06; g.globalCompositeOperation = 'overlay'
      g.fillStyle = grain; g.fillRect(0, 0, W, H)
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'
    }
  }
  const rooms = m.rooms.filter(r => r.z === z)
  const byId = new Map(rooms.map(r => [r.id, r]))
  const edges = surfaceEdges(rooms, byId)
  // the editor paints paths and roofs as two pictures and shows the materials
  // itself, between and over them, so they stay sharp and move instantly
  const mats = parts === 'all' ? (m.materials ?? []).filter(t => t.z === z) : []
  const layer = (l: MaterialLayer) => { for (const t of mats) if (materialInfo(t.item)?.layer === l) material(p, b, t) }
  layer('under')
  if (parts !== 'roofs') for (const kind of ORDER) {
    const mine = edges.filter(e => e.kind === kind)
    if (!mine.length) continue
    if (kind === 'bridge-stone') { for (const e of mine) stoneBridge(p, b, byId.get(e.a)!, byId.get(e.b)!); continue }
    const chains = chainsOf(mine, byId).sort((x, y) => chainLength(x, byId) - chainLength(y, byId))
    // roads, dirt paths and bridges go straight from room to room and turn at an angle
    // (a curve through rooms at an angle bent much too far, Kaesken); rivers curve
    const mode = kind === 'river' ? 'curve' : 'straight'
    for (const c of chains) strip(p, b[kind as Strip], WIDTH[kind as Strip], c.map(id => byId.get(id)!), kind === 'bridge', mode)
  }
  layer('trees')
  if (parts !== 'paths') for (const bld of buildingsOf(rooms, byId)) roof(p, b, withRaisedAbove(bld, rooms, byId))
  layer('over')
  g.restore()
}

/** One placed material: its image, centred on (x, y), scaled and turned. */
function material(p: Paint, b: Brushes, t: DaMapMaterial) {
  const im = b.materials.get(t.item), info = materialInfo(t.item)
  if (!im || !info) return
  const k = (t.scale ?? 1) / MATERIAL_PX * p.s
  const [cx, cy] = px(p, t.x, t.y)
  p.g.save()
  p.g.translate(cx, cy)
  if (t.rot) p.g.rotate(t.rot * Math.PI / 180)
  p.g.drawImage(im, -info.w * k / 2, -info.h * k / 2, info.w * k, info.h * k)
  p.g.restore()
}

// ── Paths ───────────────────────────────────────────────────────────────────

interface Edge { a: number; b: number; kind: string }
/** One edge per pair of linked rooms that has a surface (either way's exit may carry it). */
function surfaceEdges(rooms: DaMapRoom[], byId: Map<number, DaMapRoom>): Edge[] {
  const seen = new Map<string, Edge>()
  for (const r of rooms) for (const e of r.exits) {
    if (!e.surface || !byId.has(e.to) || e.to === r.id) continue
    const key = r.id < e.to ? `${r.id}-${e.to}` : `${e.to}-${r.id}`
    if (!seen.has(key)) seen.set(key, { a: r.id, b: e.to, kind: e.surface })
  }
  return [...seen.values()]
}

/**
 * Join edges into runs that a single curve can follow. Where several edges meet,
 * the two that line up best (nearest to straight on) carry on through; the rest
 * end there, under the through road.
 */
function chainsOf(edges: Edge[], byId: Map<number, DaMapRoom>): number[][] {
  const adj = new Map<number, number[]>()
  for (const e of edges) {
    if (!adj.has(e.a)) adj.set(e.a, [])
    if (!adj.has(e.b)) adj.set(e.b, [])
    adj.get(e.a)!.push(e.b); adj.get(e.b)!.push(e.a)
  }
  // at each room, which neighbour continues the run from which
  const through = new Map<string, number>()
  const ang = (from: number, to: number) => { const a = byId.get(from)!, b = byId.get(to)!; return Math.atan2(b.y - a.y, b.x - a.x) }
  for (const [n, ns] of adj) {
    if (ns.length < 2) continue
    const pairs: [number, number, number][] = []
    for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
      let d = Math.abs(ang(n, ns[i]) - ang(n, ns[j])); if (d > Math.PI) d = 2 * Math.PI - d
      pairs.push([d, ns[i], ns[j]])
    }
    pairs.sort((x, y) => y[0] - x[0])
    const used = new Set<number>()
    for (const [d, x, y] of pairs) {
      if (used.has(x) || used.has(y)) continue
      // a bend sharper than ~70° from straight reads as two roads meeting, not one road turning,
      // except where only two meet (a street that turns a corner)
      if (ns.length > 2 && d < Math.PI * 0.6) continue
      used.add(x); used.add(y)
      through.set(`${n}:${x}`, y); through.set(`${n}:${y}`, x)
    }
  }
  const done = new Set<string>()
  const ek = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`)
  const walk = (prev: number, cur: number, out: number[]) => {
    for (;;) {
      const next = through.get(`${cur}:${prev}`)
      if (next == null || done.has(ek(cur, next))) return
      done.add(ek(cur, next)); out.push(next)
      prev = cur; cur = next
    }
  }
  const chains: number[][] = []
  for (const e of edges) {
    if (done.has(ek(e.a, e.b))) continue
    done.add(ek(e.a, e.b))
    const fwd = [e.b]; walk(e.a, e.b, fwd)
    const back: number[] = []; walk(e.b, e.a, back)
    chains.push([...back.reverse(), e.a, ...fwd])
  }
  return chains
}
const chainLength = (c: number[], byId: Map<number, DaMapRoom>) => {
  let L = 0
  for (let i = 1; i < c.length; i++) { const a = byId.get(c[i - 1])!, b = byId.get(c[i])!; L += Math.hypot(b.x - a.x, b.y - a.y) }
  return L
}

/** A smooth curve through the rooms' centres (centripetal Catmull-Rom), as points about half a unit apart. */
function smooth(pts: { x: number; y: number }[], closed: boolean): { x: number; y: number }[] {
  if (pts.length < 3) return densify(pts)
  const P = closed ? [pts[pts.length - 2], ...pts, pts[1]] : [mirror(pts[1], pts[0]), ...pts, mirror(pts[pts.length - 2], pts[pts.length - 1])]
  const out: { x: number; y: number }[] = []
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]]
    const t = (a: typeof p0, b: typeof p0) => Math.pow(Math.hypot(b.x - a.x, b.y - a.y), 0.5) || 1e-3
    const t1 = t(p0, p1), t2 = t1 + t(p1, p2), t3 = t2 + t(p2, p3)
    const n = Math.max(2, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / 0.5))
    for (let k = 0; k < n; k++) {
      const u = t1 + (t2 - t1) * (k / n)
      const lerp = (a: typeof p0, b: typeof p0, ta: number, tb: number) => {
        const w = (u - ta) / (tb - ta)
        return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w }
      }
      const A1 = lerp(p0, p1, 0, t1), A2 = lerp(p1, p2, t1, t2), A3 = lerp(p2, p3, t2, t3)
      const B1 = lerp(A1, A2, 0, t2), B2 = lerp(A2, A3, t1, t3)
      out.push(lerp(B1, B2, t1, t2))
    }
  }
  out.push(pts[pts.length - 1])
  return out
}
const mirror = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: 2 * b.x - a.x, y: 2 * b.y - a.y })
/** Join the points along a straight run into one piece (a straight street is drawn as one long
 *  piece instead of a sliver every half unit); curves keep every point. Looks the same, draws far less. */
function straightRuns(pts: { x: number; y: number }[]) {
  if (pts.length < 3) return pts
  const out = [pts[0]]
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1]
    const a1 = Math.atan2(b.y - a.y, b.x - a.x), a2 = Math.atan2(c.y - b.y, c.x - b.x)
    let d = Math.abs(a1 - a2); if (d > Math.PI) d = 2 * Math.PI - d
    if (d > 0.02) out.push(b)
  }
  out.push(pts[pts.length - 1])
  return out
}
function densify(pts: { x: number; y: number }[]) {
  const out: { x: number; y: number }[] = []
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.5))
    for (let k = 0; k < n; k++) out.push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n })
  }
  out.push(pts[pts.length - 1])
  return out
}

/**
 * Draw a brush image along a curve, the way a Clip Studio ribbon brush does:
 * the image's width spans the path and its length repeats along it, bending
 * with the curve a sliver at a time.
 */
type Pt = { x: number; y: number }
/** North/south/east/west: the two rooms line up across or down. */
const axial = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 0.01 || Math.abs(a.y - b.y) < 0.01
/** b is a corner: both legs run north/south/east/west and the road changes direction there. */
function cornerAt(a: Pt, b: Pt, c: Pt) {
  if (!axial(a, b) || !axial(b, c)) return false
  const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x), dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)
  return Math.abs(cross) > 1e-6 || dot < 0
}

/**
 * The line a road follows. A north/south/east/west leg is always dead straight, and two such
 * legs meet at a sharp corner (those points go in `corners`). A leg at an angle curves, leaving
 * and joining any straight leg beside it in that leg's own direction. A road with no straight
 * legs curves through its rooms exactly as before.
 */
function mixedPath(rooms: Pt[], closed: boolean, corners: Set<Pt>): Pt[] {
  const segs = rooms.length - 1
  const isAxial = Array.from({ length: segs }, (_, i) => axial(rooms[i], rooms[i + 1]))
  if (!isAxial.some(Boolean)) return straightRuns(smooth(rooms, closed))
  const unit = (a: Pt, b: Pt) => { const d = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / d, y: (b.y - a.y) / d } }
  const seg = (i: number) => (closed ? (i + segs) % segs : i)
  const has = (i: number) => closed || (i >= 0 && i < segs)
  // the direction the road has as it passes room j
  const tangent = (j: number): Pt => {
    const inn = seg(j - 1), out = seg(j)
    if (has(j - 1) && isAxial[inn]) return unit(rooms[inn], rooms[inn + 1])
    if (has(j) && isAxial[out]) return unit(rooms[out], rooms[out + 1])
    if (!has(j - 1)) return unit(rooms[j], rooms[j + 1])
    if (!has(j)) return unit(rooms[j - 1], rooms[j])
    return unit(rooms[inn], rooms[out + 1])
  }
  const out: Pt[] = [rooms[0]]
  for (let i = 0; i < segs; i++) {
    const a = rooms[i], b = rooms[i + 1]
    if (!isAxial[i]) {
      // a curve that leaves a along a's direction and arrives at b along b's
      const d = Math.hypot(b.x - a.x, b.y - a.y) / 3, ta = tangent(i), tb = tangent(i + 1)
      const c1 = { x: a.x + ta.x * d, y: a.y + ta.y * d }, c2 = { x: b.x - tb.x * d, y: b.y - tb.y * d }
      const n = Math.max(2, Math.ceil(d * 3 / 0.5))
      for (let k = 1; k < n; k++) {
        const t = k / n, u = 1 - t
        out.push({ x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x, y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y })
      }
    }
    out.push(b)
    // two straight legs that change direction here meet at a corner
    const nx = seg(i + 1)
    if (isAxial[i] && has(i + 1) && isAxial[nx] && cornerAt(a, b, rooms[nx + 1])) corners.add(b)
  }
  // a loop's first room is its last one too
  if (closed && corners.has(out[out.length - 1])) corners.add(out[0])
  return straightRuns(out)
}

function strip(p: Paint, img: CanvasImageSource, width: number, rooms: DaMapRoom[], shadow: boolean, mode: 'straight' | 'curve' | 'mixed' = 'curve') {
  if (!onCanvas(p, rooms, width + 4)) return
  const closed = rooms.length > 3 && rooms[0].id === rooms[rooms.length - 1].id
  const straight = mode === 'straight'
  const at = rooms.map(r => ({ x: r.x, y: r.y }))
  // the points where a piece runs on past the room so the corner is filled (a bridge: every inner room)
  const corners = new Set<Pt>()
  const pts = straight ? straightRuns(at) : mode === 'mixed' ? mixedPath(at, closed, corners) : straightRuns(smooth(at, closed))
  if (straight) {
    for (let i = 1; i < pts.length - 1; i++) corners.add(pts[i])
    if (closed && pts.length > 3) { corners.add(pts[0]); corners.add(pts[pts.length - 1]) }
  }
  // how far each piece runs on past a corner: just enough for the outer edges to meet
  // (half a width at a right angle, less at a gentle turn, capped at a sharp one)
  const ext = new Map<Pt, number>()
  const n = pts.length
  pts.forEach((q, i) => {
    if (!corners.has(q)) return
    const prev = i > 0 ? pts[i - 1] : closed ? pts[n - 2] : null
    const next = i < n - 1 ? pts[i + 1] : closed ? pts[1] : null
    if (!prev || !next) return
    const a1 = Math.atan2(q.y - prev.y, q.x - prev.x), a2 = Math.atan2(next.y - q.y, next.x - q.x)
    let t = Math.abs(a1 - a2); if (t > Math.PI) t = 2 * Math.PI - t
    ext.set(q, Math.min(width, (width / 2) * Math.tan(t / 2)))
  })
  const { w: iw, h: ih } = sizeOf(img)
  const unitsPerImg = width * ih / iw          // how long one copy of the image is, along the path
  const g = p.g
  if (shadow) {
    // bridges cast a soft shadow down-right (palette.txt)
    g.save()
    // shadowBlur, not a blur filter: a filter blurs a layer the size of the whole picture, every time
    g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = width * p.s; g.lineCap = straight ? 'butt' : 'round'; g.lineJoin = straight ? 'miter' : 'round'
    g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 1.2 * p.s; g.shadowOffsetX = 1.2 * p.s; g.shadowOffsetY = 1.6 * p.s
    g.beginPath()
    pts.forEach((q, i) => { const [x, y] = px(p, q.x, q.y); if (i) g.lineTo(x, y); else g.moveTo(x, y) })
    g.stroke(); g.restore()
  }
  const pad = width
  const cx0 = p.ox - pad, cy0 = p.oy - pad, cx1 = p.ox + g.canvas.width / p.s + pad, cy1 = p.oy + g.canvas.height / p.s + pad
  let along = 0
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1], b = pts[i]
    let len = Math.hypot(b.x - a.x, b.y - a.y)
    if (len < 1e-6) continue
    if (corners.has(a) || corners.has(b)) {
      // at a turn each piece runs on half a width past the room, so the corner is filled, not notched
      const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, e0 = ext.get(a) ?? 0, e1 = ext.get(b) ?? 0
      a = { x: a.x - ux * e0, y: a.y - uy * e0 }; b = { x: b.x + ux * e1, y: b.y + uy * e1 }
      len += e0 + e1
    }
    // a sliver off the canvas (the editor paints just what's on screen) is skipped, but still counts along the path
    if (Math.max(a.x, b.x) < cx0 || Math.min(a.x, b.x) > cx1 || Math.max(a.y, b.y) < cy0 || Math.min(a.y, b.y) > cy1) { along += len; continue }
    const angle = Math.atan2(b.y - a.y, b.x - a.x) - Math.PI / 2
    // source rows for this sliver, wrapping round the image
    let v = (along / unitsPerImg % 1) * ih
    let left = len / unitsPerImg * ih
    let d = 0
    const [x0, y0] = px(p, a.x, a.y)
    // set the turn directly (save/restore for every piece is most of the cost on a big map)
    const ca = Math.cos(angle), sa = Math.sin(angle)
    g.setTransform(ca, sa, -sa, ca, x0, y0)
    const scale = len * p.s / (len / unitsPerImg * ih)   // destination px per source row
    while (left > 1e-6) {
      const take = Math.min(left, ih - v)
      // a hair of overlap so slivers never show a seam
      g.drawImage(img, 0, v, iw, take, -width * p.s / 2, d * scale, width * p.s, take * scale + 0.75)
      d += take; left -= take; v = 0
    }
    along += len
  }
  g.setTransform(1, 0, 0, 1, 0, 0)
}

/** A stone bridge: the bridge picture stretched along a straight link. */
function stoneBridge(p: Paint, b: Brushes, r1: DaMapRoom, r2: DaMapRoom) {
  if (!onCanvas(p, [r1, r2], 12)) return
  const { w: iw, h: ih } = sizeOf(b.bridgeStone)
  const len = Math.hypot(r2.x - r1.x, r2.y - r1.y)
  if (!len) return
  const thick = 9, g = p.g
  const [x, y] = px(p, r1.x, r1.y)
  g.save()
  g.translate(x, y); g.rotate(Math.atan2(r2.y - r1.y, r2.x - r1.x))
  g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 1.5 * p.s; g.shadowOffsetX = 1 * p.s; g.shadowOffsetY = 1.4 * p.s
  g.drawImage(b.bridgeStone, 0, 0, iw, ih, -2 * p.s, -thick / 2 * p.s, (len + 4) * p.s, thick * p.s)
  g.restore()
}

// ── Buildings ───────────────────────────────────────────────────────────────

/** How many storeys up a room's roof is (0 = not raised). */
export const roofLevel = (r: DaMapRoom) => r.raised ?? 0

/** Linked roofed rooms at the same roof level, each set one roof. The
 *  building name isn't used. Higher roofs come later, so they're drawn on top. */
export function buildingsOf(rooms: DaMapRoom[], byId: Map<number, DaMapRoom>): DaMapRoom[][] {
  const parent = new Map<number, number>()
  const find = (x: number): number => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x)!)!); x = parent.get(x)! } return x }
  for (const r of rooms) if (r.building) parent.set(r.id, r.id)
  for (const r of rooms) {
    if (!r.building) continue
    for (const e of r.exits) {
      const o = byId.get(e.to)
      if (o?.building && roofLevel(o) === roofLevel(r)) parent.set(find(r.id), find(o.id))
    }
  }
  const groups = new Map<number, DaMapRoom[]>()
  for (const r of rooms) if (r.building) {
    const k = find(r.id)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(r)
  }
  return [...groups.values()].sort((a, b) => roofLevel(a[0]) - roofLevel(b[0]))
}

/**
 * A roof carries on under the higher roofs linked to it, so a raised roof
 * stands ON it instead of beside it with a gap. Every higher set joined to
 * `bld` (directly, or through other higher sets) is added to its shape; those
 * roofs are drawn afterwards, on top, and hide it.
 */
function withRaisedAbove(bld: DaMapRoom[], rooms: DaMapRoom[], byId: Map<number, DaMapRoom>): DaMapRoom[] {
  const level = roofLevel(bld[0])
  const out = new Set(bld)
  const higher = buildingsOf(rooms, byId).filter(g => roofLevel(g[0]) > level)
  for (let grew = true; grew;) {
    grew = false
    for (const g of higher) {
      if (out.has(g[0])) continue
      if (g.some(r => r.exits.some(e => out.has(byId.get(e.to)!))) || [...out].some(r => r.exits.some(e => g.some(o => o.id === e.to)))) {
        for (const r of g) out.add(r)
        grew = true
      }
    }
  }
  return [...out]
}

/** Half a room's footprint under a roof, in map units (a room is 8 across, rooms usually 20 apart). */
const HALF = 9

/**
 * One roof over a whole building: the rooms' squares, joined along their
 * links, filled with roof tiles, edged, with the ridge running room to room and
 * hip lines out to the corners at its ends.
 */
function roof(p: Paint, b: Brushes, rooms: DaMapRoom[]) {
  if (!onCanvas(p, rooms, 16)) return
  const g = p.g
  const ids = new Set(rooms.map(r => r.id))
  const links: [DaMapRoom, DaMapRoom][] = []
  const seen = new Set<string>()
  for (const r of rooms) for (const e of r.exits) {
    if (!ids.has(e.to) || e.to === r.id) continue
    const k = r.id < e.to ? `${r.id}-${e.to}` : `${e.to}-${r.id}`
    if (seen.has(k)) continue
    seen.add(k)
    links.push([r, rooms.find(o => o.id === e.to)!])
  }
  // rings of four linked rooms: r - a - q - c - r
  const nb = new Map<number, Set<number>>()
  for (const [a, c] of links) { (nb.get(a.id) ?? nb.set(a.id, new Set()).get(a.id)!).add(c.id); (nb.get(c.id) ?? nb.set(c.id, new Set()).get(c.id)!).add(a.id) }
  const byIdHere = new Map(rooms.map(r => [r.id, r]))
  const quads: DaMapRoom[][] = [], seenQ = new Set<string>()
  for (const r of rooms) {
    const ns = [...(nb.get(r.id) ?? [])]
    for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
      for (const q of nb.get(ns[i]) ?? []) {
        if (q === r.id || !nb.get(ns[j])?.has(q)) continue
        const k = [r.id, ns[i], q, ns[j]].sort((x, y) => x - y).join(',')
        if (seenQ.has(k)) continue
        seenQ.add(k)
        quads.push([r.id, ns[i], q, ns[j]].map(id => byIdHere.get(id)!))
      }
    }
  }
  const shape = (half: number) => {
    const path = new Path2D()
    for (const r of rooms) {
      const [x, y] = px(p, r.x - half, r.y - half)
      path.rect(x, y, half * 2 * p.s, half * 2 * p.s)
    }
    for (const [a, c] of links) {
      // a band between the two squares, as wide as a square, so they read as one building
      const dx = c.x - a.x, dy = c.y - a.y, L = Math.hypot(dx, dy)
      if (!L) continue
      const nx = -dy / L * half, ny = dx / L * half
      const pts = [[a.x + nx, a.y + ny], [c.x + nx, c.y + ny], [c.x - nx, c.y - ny], [a.x - nx, a.y - ny]].map(([x, y]) => px(p, x, y))
      // wind it the same way as rect() (clockwise on screen), or "nonzero" would cut a hole where they overlap
      let area = 0
      for (let i = 0; i < 4; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % 4]; area += x1 * y2 - x2 * y1 }
      if (area < 0) pts.reverse()
      path.moveTo(...pts[0]); for (const q of pts.slice(1)) path.lineTo(...q); path.closePath()
    }
    // four rooms linked in a ring (a block round a courtyard) would leave a hole in the middle: fill it
    for (const quad of quads) {
      const pts = quad.map(r => px(p, r.x, r.y))
      let area = 0
      for (let i = 0; i < 4; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % 4]; area += x1 * y2 - x2 * y1 }
      if (area < 0) pts.reverse()
      path.moveTo(...pts[0]); for (const q of pts.slice(1)) path.lineTo(...q); path.closePath()
    }
    return path
  }
  const outer = shape(HALF), inner = shape(HALF - 0.7)
  // which way the roof runs: along the building's longer side
  const xs = rooms.map(r => r.x), ys = rooms.map(r => r.y)
  const wide = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys)

  g.save()
  // the edge, casting a soft shadow down-right
  g.save()
  // a raised roof stands higher, so its shadow falls further, more for each storey
  const up = 1 + 0.8 * roofLevel(rooms[0])
  g.shadowColor = 'rgba(0,0,0,0.58)'; g.shadowBlur = 1.5 * up * p.s; g.shadowOffsetX = 1.2 * up * p.s; g.shadowOffsetY = 1.8 * up * p.s
  g.fillStyle = ROOF_EDGE; g.fill(outer, 'nonzero')
  g.restore()
  const tiles = g.createPattern(b.roofTiles, 'repeat')
  if (tiles) {
    const k = p.s / BRUSH_PX * 1.4
    tiles.setTransform(wide ? new DOMMatrix().scaleSelf(k) : new DOMMatrix().rotateSelf(90).scaleSelf(k))
    g.fillStyle = tiles
  } else g.fillStyle = '#202228'
  g.fill(inner, 'nonzero')
  // light from the top-left: one slope a shade lighter than the other
  g.save()
  g.clip(inner, 'nonzero')
  const [cx0, cy0] = px(p, Math.min(...xs) - HALF, Math.min(...ys) - HALF)
  const [cx1, cy1] = px(p, Math.max(...xs) + HALF, Math.max(...ys) + HALF)
  const grad = g.createLinearGradient(cx0, cy0, wide ? cx0 : cx1, wide ? cy1 : cy0)
  grad.addColorStop(0, 'rgba(255,255,255,0.05)'); grad.addColorStop(0.5, 'rgba(255,255,255,0)')
  grad.addColorStop(0.5, 'rgba(0,0,0,0.10)'); grad.addColorStop(1, 'rgba(0,0,0,0.14)')
  g.fillStyle = grad; g.fillRect(cx0, cy0, cx1 - cx0, cy1 - cy0)

  // ridge and hips
  g.strokeStyle = ROOF_RIDGE; g.lineWidth = Math.max(1, 0.45 * p.s); g.lineCap = 'round'
  const line = (x1: number, y1: number, x2: number, y2: number) => {
    const [a, c] = [px(p, x1, y1), px(p, x2, y2)]
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(c[0], c[1]); g.stroke()
  }
  const h = HALF - 0.7
  if (rooms.length === 1 || !links.length) {
    for (const r of rooms) {
      // a hipped roof on one square: a short ridge along the long way and four hips
      const rx = wide ? 3 : 0, ry = wide ? 0 : 3
      line(r.x - rx, r.y - ry, r.x + rx, r.y + ry)
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const ex = r.x + (wide ? sx * rx : 0), ey = r.y + (wide ? 0 : sy * ry)
        line(r.x + sx * h, r.y + sy * h, ex, ey)
      }
    }
  } else {
    for (const [a, c] of links) line(a.x, a.y, c.x, c.y)
    const degree = new Map<number, DaMapRoom[]>()
    for (const [a, c] of links) {
      if (!degree.has(a.id)) degree.set(a.id, [])
      if (!degree.has(c.id)) degree.set(c.id, [])
      degree.get(a.id)!.push(c); degree.get(c.id)!.push(a)
    }
    for (const r of rooms) {
      const ns = degree.get(r.id) ?? []
      if (ns.length !== 1) continue
      // the end of the ridge: hips out to the two corners facing away from the rest of the building
      const n = ns[0], dx = n.x - r.x, dy = n.y - r.y
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
        .map(([sx, sy]) => ({ x: r.x + sx * h, y: r.y + sy * h, d: sx * dx + sy * dy }))
        .sort((u, v) => u.d - v.d)
      line(corners[0].x, corners[0].y, r.x, r.y)
      line(corners[1].x, corners[1].y, r.x, r.y)
    }
  }
  g.restore()
  g.restore()
}
