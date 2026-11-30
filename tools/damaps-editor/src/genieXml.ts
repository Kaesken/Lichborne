// Genie map export — a .damap written as a Genie client map (Map1_Crossing.xml style)
//
// The same shape Genie's own maps use, read back by readGenieXml: <zone name id>, one
// <node id name note color> per room with its <description>s, <position x y z /> and
// <arc exit move [hidden="True"] destination />, then the <label text> place names.
// Only the map: pictures, roofs, roads, materials and Lich numbers have no place in it.
// Attached squares keep their target map's file name in the note, as Genie expects.
// Written with CRLF line ends, no BOM, like the maps Genie ships.

import type { DaMapFile } from '../../../src/renderer/components/panels/damaps/build/damapFormat'

// text escapes & < > only (as Genie writes it); attributes also escape "
const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const esc = (s: string) => escText(s).replace(/"/g, '&quot;')
const n = (v: number) => String(Math.round(v))

export function damapToGenieXml(m: DaMapFile): string {
  const out: string[] = ['<?xml version="1.0" encoding="utf-8"?>', `<zone name="${esc(m.name)}" id="${esc(m.id)}">`]
  for (const r of m.rooms) {
    const note = [...(r.linksTo ? [r.linksTo] : []), ...(r.aliases ?? [])].join('|')
    out.push(`  <node id="${r.id}" name="${esc(r.title)}"${note ? ` note="${esc(note)}"` : ''}${r.color ? ` color="${esc(r.color)}"` : ''}>`)
    for (const d of r.descriptions) if (d.trim()) out.push(`    <description>${escText(d)}</description>`)
    out.push(`    <position x="${n(r.x)}" y="${n(r.y)}" z="${n(r.z)}" />`)
    for (const e of r.exits) {
      out.push(`    <arc exit="${esc(e.exit || 'go')}"${e.move ? ` move="${esc(e.move)}"` : ''}${e.hidden ? ' hidden="True"' : ''}${e.to ? ` destination="${e.to}"` : ''} />`)
    }
    out.push('  </node>')
  }
  for (const l of m.labels) {
    out.push(`  <label text="${esc(l.text)}">`, `    <position x="${n(l.x)}" y="${n(l.y)}" z="${n(l.z ?? 0)}" />`, '  </label>')
  }
  out.push('</zone>')
  return out.join('\r\n') + '\r\n'
}
