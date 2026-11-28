// DaMaps Editor — "Get latest maps": bring a map folder up to date with the
// official maps in the Da'Maps repository on GitHub (Kaesken/Da-Maps, maps/ on main).
//
// Maps are matched by their link name (`file` inside the map), never by file
// name, because people rename their .damap files. To tell "you changed this
// map" from "this is just an older official copy", it remembers what each
// official map looked like when it was last downloaded (a git blob hash per
// link name, kept in the editor's own settings folder):
//   - not in the folder yet            → added
//   - the same as the official one     → nothing to do
//   - unchanged since the last download (or no record yet and it matches an
//     older official copy we can't know about) → updated in place
//   - changed by you                   → only replaced if you say so
// A file is replaced by writing beside it then renaming. An official map that
// was renamed on GitHub renames your copy too, unless you changed that map, or
// another file already has the new name.
//
// No Electron imports, so a plain Node harness can drive it with any fetch.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { parseDamap } from '../../damaps/damapFormat'

export const OFFICIAL_REPO = 'Kaesken/Da-Maps'
export const OFFICIAL_REF = 'main'
export const OFFICIAL_DIR = 'maps'

type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>

export interface Source { repo: string; ref: string; dir: string }
export const OFFICIAL: Source = { repo: OFFICIAL_REPO, ref: OFFICIAL_REF, dir: OFFICIAL_DIR }

/** Git's id for a file's content, which GitHub's folder listing gives per file. */
export const blobSha = (buf: Buffer) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex')

interface Local { path: string; sha: string }
export interface PlanItem { link: string; name: string; remoteName: string; remoteSha: string; local?: Local }
export interface Plan {
  added: PlanItem[]
  updated: PlanItem[]
  /** maps you changed that also have a newer official version */
  changedByYou: PlanItem[]
  same: number
  /** maps already up to date whose official file name changed: [your file, official name] */
  renamed: [Local & { name: string }, string][]
}
export type Record_ = Record<string, string>   // link name (lower case) → official sha last downloaded


function readLocal(folder: string): Map<string, Local & { name: string }> {
  const out = new Map<string, Local & { name: string }>()
  if (!fs.existsSync(folder)) return out
  for (const f of fs.readdirSync(folder)) {
    if (!f.toLowerCase().endsWith('.damap')) continue
    const p = path.join(folder, f)
    try {
      const buf = fs.readFileSync(p)
      const m = parseDamap(buf.toString('utf8'))
      const key = m.file.toLowerCase()
      if (!out.has(key)) out.set(key, { path: p, sha: blobSha(buf), name: m.name })
    } catch { /* not a readable map: leave it alone */ }
  }
  return out
}

/** Work out what an update would do. Downloads only the maps that differ. */
export async function planUpdate(folder: string, record: Record_, fetchFn: Fetch, src: Source = OFFICIAL):
  Promise<{ plan: Plan; texts: Map<string, string> } | { error: string }> {
  // The list of maps: index.json, which the Da'Maps repository's workflow writes beside them,
  // fetched from GitHub's file server (no limit for people without a login,
  // unlike GitHub's API).
  const raw = `https://raw.githubusercontent.com/${src.repo}/${src.ref}/${src.dir}`
  const idx = await fetchFn(`${raw}/index.json`, { headers: { 'User-Agent': 'DaMaps-Editor' } })
  if (idx.status === 404) return { error: 'There are no official maps on Lichborne\'s GitHub yet. They arrive when the Da\'Maps maps are added to Lichborne.' }
  if (idx.status === 429 || idx.status === 403) return { error: 'GitHub is busy right now. Try again in a little while.' }
  if (!idx.ok) return { error: `GitHub answered ${idx.status}. Try again later.` }
  let listed: { name: string; sha: string }[]
  try { listed = (JSON.parse(await idx.text()) as { maps?: { name: string; sha: string }[] }).maps ?? [] }
  catch { return { error: 'The list of official maps on GitHub couldn\'t be read. Try again later.' } }
  const remote = listed.filter(e => typeof e.name === 'string' && e.name.toLowerCase().endsWith('.damap') && !/[\\/]/.test(e.name))
    .map(e => ({ ...e, download_url: `${raw}/${encodeURIComponent(e.name)}` }))
  const local = readLocal(folder)
  const plan: Plan = { added: [], updated: [], changedByYou: [], same: 0, renamed: [] }
  const texts = new Map<string, string>()
  // The link name is inside the file, so a remote map has to be read to place
  // it, unless a local copy already has exactly its content.
  const localBySha = new Map([...local.entries()].map(([k, v]) => [v.sha, k]))
  for (const e of remote) {
    const sameKey = localBySha.get(e.sha)
    if (sameKey) {
      plan.same++; record[sameKey] = e.sha
      const mine = local.get(sameKey)!
      if (path.basename(mine.path) !== e.name) plan.renamed.push([mine, e.name])
      continue
    }
    const r = await fetchFn(e.download_url, { headers: { 'User-Agent': 'DaMaps-Editor' } })
    if (!r.ok) return { error: `Couldn't download ${e.name} (GitHub answered ${r.status}).` }
    const text = await r.text()
    let m
    try { m = parseDamap(text) } catch { continue }      // not a map this editor can read: skip it
    const key = m.file.toLowerCase()
    texts.set(key, text)
    const mine = local.get(key)
    const item: PlanItem = { link: m.file, name: m.name, remoteName: e.name, remoteSha: e.sha, local: mine }
    if (!mine) plan.added.push(item)
    else if (record[key] && mine.sha === record[key]) plan.updated.push(item)
    else plan.changedByYou.push(item)
  }
  return { plan, texts }
}

/** Rename `from` to the official `name` in the same folder, unless another file
 *  already has that name. Returns the new path, or null when it stayed put. */
function follow(from: string, name: string): string | null {
  const to = path.join(path.dirname(from), name)
  if (to === from) return null
  const caseOnly = to.toLowerCase() === from.toLowerCase()
  if (!caseOnly && fs.existsSync(to)) return null
  fs.renameSync(from, to)
  return to
}

/** Write the update. `replaceMine` also replaces the maps you changed. Returns
 *  the files written, and the files renamed to their official name ([from, to]). */
export function applyUpdate(folder: string, plan: Plan, texts: Map<string, string>, record: Record_, replaceMine: boolean):
  { written: string[]; renamed: [string, string][] } {
  fs.mkdirSync(folder, { recursive: true })
  const written: string[] = [], renamed: [string, string][] = []
  const write = (item: PlanItem, target: string) => {
    const text = texts.get(item.link.toLowerCase())!
    const tmp = target + '.tmp'
    fs.writeFileSync(tmp, text, 'utf8')
    fs.renameSync(tmp, target)
    record[item.link.toLowerCase()] = item.remoteSha
    const to = follow(target, item.remoteName)
    if (to) renamed.push([target, to])
    written.push(to ?? target)
  }
  for (const [mine, name] of plan.renamed) {
    const to = follow(mine.path, name)
    if (to) renamed.push([mine.path, to])
  }
  for (const item of plan.added) {
    let target = path.join(folder, item.remoteName)
    for (let k = 2; fs.existsSync(target); k++) target = path.join(folder, item.remoteName.replace(/\.damap$/i, `_${k}.damap`))
    write(item, target)
  }
  for (const item of plan.updated) write(item, item.local!.path)
  if (replaceMine) for (const item of plan.changedByYou) write(item, item.local!.path)
  return { written, renamed }
}
