/*
 * editor/dev/synthetic.ts — a Fallout-scale project for the performance test
 * (src/editor/__tests__/scale.test.ts) and the dev-only ?synthetic=<n> URL
 * flag (store/projectStore.ts; never in a production build): Wayside's
 * conversations cloned under fresh uids (the library's renewUids) into
 * dialogue/gen/<batch>/…, until there are `conversations` of them. Small
 * conversations are cloned several times into one file (each copy reachable
 * from its own entry; topics only once, since only a topic's start Choice
 * may omit `otherwise`), so 2,000 files make about 41,500 nodes. Clones keep calling and including the originals by
 * address, so the project is as clean as Wayside. Nothing here ships.
 */

import { formatContext, formatFile, renewUids, seededRandom, uidGenerator } from '@/bdf4'

/** `base`: Wayside's files (path → text). */
export function syntheticProject(base: Readonly<Record<string, string>>, conversations: number): { texts: Record<string, string>; nodes: number } {
  const ctx = formatContext(Object.entries(base).filter(([p]) => p.startsWith('schema/')).map(([, t]) => JSON.parse(t)))
  const convs = Object.keys(base).filter(p => p.endsWith('.conv.json')).sort()
  const gen = uidGenerator(seededRandom(2026))
  const texts = { ...base }
  let nodes = 0
  for (const p of convs) nodes += JSON.parse(base[p]).nodes.length
  // drop dispatch blocks from clones: two thousand copies of "Marta at the bar" all answering marta would be silly, not slow
  for (let i = 0; Object.keys(texts).filter(p => p.endsWith('.conv.json')).length < conversations; i++) {
    const src = convs[i % convs.length]
    const file = JSON.parse(base[src])
    const layoutPath = src.replace('.conv.json', '.layout.json')
    const layout = base[layoutPath] ? JSON.parse(base[layoutPath]) : undefined
    const { file: copy, layout: copyLayout } = renewUids(file, layout, gen)
    delete copy.dispatch
    // a topic's start Choice is the only one exempt from the soft-lock rule, so topics are copied once per file
    const copies = file.kind === 'topic' ? 1 : Math.max(1, Math.round(26 / file.nodes.length))
    for (let j = 2; j <= copies; j++) {
      const extra = renewUids(file, layout, gen)
      copy.nodes.push(...extra.file.nodes)
      for (const [name, uid] of Object.entries(extra.file.entries)) copy.entries[`${name}_${j}`] = uid
      if (copyLayout && extra.layout?.positions) {
        for (const [uid, p] of Object.entries(extra.layout.positions)) copyLayout.positions![uid] = { x: p.x, y: p.y + j * 2000 }
      }
    }
    const at = `dialogue/gen/b${String(Math.floor(i / 100)).padStart(3, '0')}/${src.slice('dialogue/'.length).replace(/\//g, '_').replace('.conv.json', '')}_${i}`
    texts[`${at}.conv.json`] = formatFile('conversation', copy, ctx)
    if (copyLayout) texts[`${at}.layout.json`] = formatFile('layout', copyLayout, ctx)
    nodes += copy.nodes.length
  }
  return { texts, nodes }
}
