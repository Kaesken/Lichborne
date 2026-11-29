// DaMaps Editor — the materials: Kaesken's Clip Studio pictures (trees,
// plazas, docks, ships, lakes, cemeteries) that can be placed on a map and
// are painted into its picture. The images are in materials/<group>/<name>.png
// (32 pixels per map unit, like the brushes); a map stores each one it uses
// as { item: '<group>/<name>', x, y, z, scale, rot } (DaMapMaterial).
//
// `layer` is where a group is painted: 'under' goes beneath roads and
// bridges (water, plazas, docks, cemeteries), 'trees' over the roads but
// under roofs, 'over' on top of everything (ships, airships). An item can
// say otherwise: market stalls and tents sit over the roads, on the plaza.
// w and h are the image's size in pixels, so the editor knows each one's
// size before the image has loaded.

export type MaterialLayer = 'under' | 'trees' | 'over'
export interface MaterialItem { id: string; name: string; w: number; h: number; layer?: MaterialLayer }
export interface MaterialGroup { id: string; name: string; layer: MaterialLayer; items: MaterialItem[] }

export const MATERIALS: MaterialGroup[] = [
  { id: 'water', name: 'Water', layer: 'under', items: [
    { id: 'water/lake-kidney', name: 'Lake (kidney)', w: 703, h: 436 },
    { id: 'water/lake-long', name: 'Long lake', w: 898, h: 352 },
    { id: 'water/pond-large', name: 'Large pond', w: 542, h: 446 },
    { id: 'water/pond-small', name: 'Small pond', w: 274, h: 236 },
    { id: 'water/pond-stone', name: 'Stone pond', w: 367, h: 370 },
    { id: 'water/pool-soft', name: 'Soft pool', w: 462, h: 228 },
  ] },
  { id: 'plaza', name: 'Plaza', layer: 'under', items: [
    { id: 'plaza/cart-rust', name: 'Cart', w: 158, h: 84, layer: 'trees' },
    { id: 'plaza/plaza-large', name: 'Large plaza', w: 1200, h: 800 },
    { id: 'plaza/plaza-plain', name: 'Plain plaza', w: 900, h: 600 },
    { id: 'plaza/plaza-round', name: 'Round plaza (fountain)', w: 820, h: 820 },
    { id: 'plaza/plaza-square', name: 'Square plaza', w: 760, h: 760 },
    { id: 'plaza/stall-corner-rust', name: 'Corner stall', w: 192, h: 189, layer: 'trees' },
    { id: 'plaza/stall-long-plum', name: 'Long stall (plum)', w: 343, h: 105, layer: 'trees' },
    { id: 'plaza/stall-small-green', name: 'Small stall (green)', w: 133, h: 95, layer: 'trees' },
    { id: 'plaza/stall-small-rust', name: 'Small stall (rust)', w: 123, h: 95, layer: 'trees' },
    { id: 'plaza/stall-square-green', name: 'Square stall (green)', w: 143, h: 135, layer: 'trees' },
    { id: 'plaza/stall-wide-blue', name: 'Wide stall (blue)', w: 215, h: 105, layer: 'trees' },
    { id: 'plaza/stall-wide-ochre', name: 'Wide stall (ochre)', w: 219, h: 105, layer: 'trees' },
    { id: 'plaza/tent-round-blue', name: 'Round tent (blue)', w: 122, h: 122, layer: 'trees' },
    { id: 'plaza/tent-round-ochre', name: 'Round tent (ochre)', w: 162, h: 162, layer: 'trees' },
  ] },
  { id: 'docks', name: 'Docks', layer: 'under', items: [
    { id: 'docks/dock-cross', name: 'Cross dock', w: 404, h: 404 },
    { id: 'docks/dock-l', name: 'L dock', w: 404, h: 404 },
    { id: 'docks/dock-pier-head', name: 'Pier with head', w: 404, h: 560 },
    { id: 'docks/dock-pier-long', name: 'Long pier', w: 794, h: 144 },
    { id: 'docks/dock-round', name: 'Round dock', w: 322, h: 322 },
    { id: 'docks/dock-square', name: 'Square dock', w: 274, h: 274 },
    { id: 'docks/dock-t', name: 'T dock', w: 404, h: 404 },
    { id: 'docks/dock-u', name: 'U dock', w: 404, h: 404 },
    { id: 'docks/dock-wide', name: 'Wide dock', w: 404, h: 209 },
  ] },
  { id: 'other', name: 'Other', layer: 'under', items: [
    { id: 'other/cemetery-large', name: 'Large cemetery', w: 420, h: 520 },
    { id: 'other/cemetery-small', name: 'Small cemetery', w: 300, h: 300 },
    { id: 'other/cemetery-wide', name: 'Wide cemetery', w: 520, h: 340 },
  ] },
  { id: 'trees', name: 'Trees', layer: 'trees', items: [
    { id: 'trees/tree-grove', name: 'Grove', w: 364, h: 344 },
    { id: 'trees/tree-natural-huge', name: 'Huge tree', w: 458, h: 439 },
    { id: 'trees/tree-natural-large-dark', name: 'Large tree (dark)', w: 279, h: 283 },
    { id: 'trees/tree-natural-large', name: 'Large tree', w: 286, h: 274 },
    { id: 'trees/tree-natural-medium-autumn', name: 'Medium tree (autumn)', w: 184, h: 170 },
    { id: 'trees/tree-natural-medium', name: 'Medium tree', w: 185, h: 193 },
    { id: 'trees/tree-natural-small', name: 'Small tree', w: 103, h: 106 },
    { id: 'trees/treehouse-round', name: 'Treehouse (round)', w: 381, h: 392 },
    { id: 'trees/treehouse-square', name: 'Treehouse (square)', w: 392, h: 381 },
  ] },
  { id: 'transportation', name: 'Transportation', layer: 'over', items: [
    { id: 'transportation/airship', name: 'Airship', w: 603, h: 257 },
    { id: 'transportation/balloon', name: 'Balloon', w: 280, h: 280 },
    { id: 'transportation/dirigible', name: 'Dirigible', w: 568, h: 186 },
    { id: 'transportation/ferry', name: 'Ferry', w: 448, h: 150 },
    { id: 'transportation/ship', name: 'Ship', w: 610, h: 178 },
  ] },
]

export const MATERIAL_PX = 32   // the images' pixels per map unit
const BY_ID = new Map(MATERIALS.flatMap(g => g.items.map(i => [i.id, { ...i, layer: i.layer ?? g.layer, group: g.name }] as const)))
export const materialInfo = (id: string) => BY_ID.get(id)
