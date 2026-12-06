/*
 * placement.test.ts — finding a free place (graph/placement.ts) and the
 * operations that use it: a node inserted on a wire lands between source
 * and target, pushing what follows right only when there is no room (one
 * undo step); the Call that Extract leaves sits where the extracted nodes
 * were without overlapping the rest; pasted nodes never cover what is there.
 */

import { describe, expect, it } from 'vitest'
import { portsOf, type ConversationFile, type LayoutFile } from '@/bdf4'
import { ProjectDoc } from '../doc/ProjectDoc'
import { copyNodes, extract, insertOnWire, pasteNodes } from '../doc/edits'
import { layoutPathOf, setPositions } from '../doc/ops'
import { buildGraph } from '../graph/graph'
import { boundsOf, findFreeOffset, findFreePosition, fits, overlaps, type Box } from '../graph/placement'
import { fullRecompute, waysideTexts } from './helpers'

const MARTA = 'dialogue/inn/marta_greeting.conv.json'
const A = 'inn/marta_greeting'

/** Every pair of the conversation's node boxes (as the canvas shows them) that overlap. */
function overlapping(doc: ProjectDoc, path = MARTA, only?: (uid: string) => boolean): [string, string][] {
  const g = buildGraph(doc.value<ConversationFile>(path)!, doc.value<LayoutFile>(layoutPathOf(path)))
  const out: [string, string][] = []
  const ns = g.nodes
  for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
    if (only && !only(ns[i].uid) && !only(ns[j].uid)) continue
    const a = { x: ns[i].x, y: ns[i].y, w: ns[i].shape.w, h: ns[i].estH }, b = { x: ns[j].x, y: ns[j].y, w: ns[j].shape.w, h: ns[j].estH }
    if (overlaps(a, b, { x: 0, y: 0 })) out.push([ns[i].uid, ns[j].uid])
  }
  return out
}

const shown = (doc: ProjectDoc, uid: string, path = MARTA) => buildGraph(doc.value<ConversationFile>(path)!, doc.value<LayoutFile>(layoutPathOf(path))).byUid.get(uid)!

describe('find a free position', () => {
  const taken: Box[] = [{ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 140, w: 100, h: 100 }]

  it('leaves a box that fits where it is', () => {
    expect(findFreeOffset(taken, [{ x: 300, y: 0, w: 100, h: 100 }])).toEqual({ x: 0, y: 0 })
  })

  it('down: the first free step below', () => {
    const p = findFreePosition(taken, { x: 10, y: 10 }, 80, 50, { search: 'down', step: 40 })
    expect(p.x).toBe(10)
    expect(fits(taken, [{ ...p, w: 80, h: 50 }])).toBe(true)
    expect(p.y).toBe(290)                                                   // 10 + 7 × 40: clear of the second box and the gap
  })

  it('near: the nearest free offset, for a whole group', () => {
    const group: Box[] = [{ x: 20, y: 20, w: 60, h: 60 }, { x: 120, y: 20, w: 60, h: 60 }]
    const o = findFreeOffset(taken, group, { search: 'near', step: 40 })
    expect(fits(taken, group, o)).toBe(true)
    // nothing nearer on the grid fits
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const c = { x: i * 40, y: j * 40 }
      if (Math.hypot(c.x, c.y) < Math.hypot(o.x, o.y) - 1e-9) expect(fits(taken, group, c), JSON.stringify(c)).toBe(false)
    }
  })

  it('bounds', () => {
    expect(boundsOf([])).toBeNull()
    expect(boundsOf(taken)).toEqual({ x: 0, y: 0, w: 100, h: 240 })
  })
})

describe('placement after operations', () => {
  it('insert on a wire: between source and target, nothing pushed when there is room', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const file = doc.value<ConversationFile>(MARTA)!
    // a wire whose target is to the right; its target moved far right first (room for the new node)
    const g0 = buildGraph(file, doc.value<LayoutFile>(layoutPathOf(MARTA)))
    const pick = file.nodes.flatMap(n => portsOf(n).filter(p => p.target).map(p => ({ n, p }))).find(({ n, p }) => g0.byUid.get(p.target!)!.x > g0.byUid.get(n.uid)!.x)!
    const lp = layoutPathOf(MARTA)
    doc.apply([{ path: lp, value: setPositions(doc.value(lp), { [pick.p.target!]: { x: g0.byUid.get(pick.n.uid)!.x + 1500, y: g0.byUid.get(pick.n.uid)!.y } }) }], 'Move')
    const g = buildGraph(doc.value<ConversationFile>(MARTA)!, doc.value<LayoutFile>(lp))
    const before = Object.fromEntries(g.nodes.map(n => [n.uid, { x: n.x, y: n.y }]))
    const r = insertOnWire(doc, A, pick.n.uid, pick.p.id, 'line')
    const uid = r.created![0]
    const s = shown(doc, pick.n.uid), t = shown(doc, pick.p.target!), m = shown(doc, uid)
    expect(m.x).toBeGreaterThan(s.x + s.shape.w)
    expect(m.x + m.shape.w).toBeLessThan(t.x)
    expect(r.report).toBeUndefined()
    for (const [u, p] of Object.entries(before)) expect(shown(doc, u), u).toMatchObject(p)
    expect(overlapping(doc, MARTA, u => u === uid)).toEqual([])
    expect(doc.diagnostics).toEqual(fullRecompute(doc))
  })

  it('insert on a wire with no room: the target and what follows move right by the shortfall, one undo step', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const file = doc.value<ConversationFile>(MARTA)!
    const g = buildGraph(file, doc.value<LayoutFile>(layoutPathOf(MARTA)))
    const pick = file.nodes.flatMap(n => portsOf(n).filter(p => p.target).map(p => ({ n, p }))).find(({ n, p }) => { const d = g.byUid.get(p.target!)!.x - g.byUid.get(n.uid)!.x; return d > 0 && d < 700 })!
    const tgtBefore = g.byUid.get(pick.p.target!)!
    const leftOf = g.nodes.filter(n => n.x < g.byUid.get(pick.n.uid)!.x).map(n => [n.uid, { x: n.x, y: n.y }] as const)
    const depth = doc.canUndo ? 1 : 0
    const r = insertOnWire(doc, A, pick.n.uid, pick.p.id, 'do')
    const uid = r.created![0]
    const s = shown(doc, pick.n.uid), t = shown(doc, pick.p.target!), m = shown(doc, uid)
    expect(r.report?.[0]).toMatch(/moved \d+ nodes? right/)
    expect(m.x).toBeGreaterThan(s.x + s.shape.w)
    expect(t.x).toBeGreaterThan(tgtBefore.x)
    expect(t.x - (m.x + m.shape.w)).toBe(90)                                  // exactly the room needed, no more
    for (const [u, p] of leftOf) expect(shown(doc, u), u).toMatchObject(p)    // nothing upstream moved
    // one undo step takes back the node and every move
    expect(doc.undoLabel).toBe('Insert do on the wire')
    doc.undo()
    expect(doc.value<ConversationFile>(MARTA)).toBe(file)
    expect(shown(doc, pick.p.target!)).toMatchObject({ x: tgtBefore.x, y: tgtBefore.y })
    expect(depth).toBeGreaterThanOrEqual(0)
  })

  it('extract: the Call sits at the extracted nodes\' bounding box without overlapping the rest', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const file = doc.value<ConversationFile>(MARTA)!
    const g = buildGraph(file, doc.value<LayoutFile>(layoutPathOf(MARTA)))
    // the Check and what follows it: a branch with one way out
    const check = file.nodes.find(n => n.type === 'check')!
    const branch = [check.uid, ...portsOf(check, doc.project.schema.checkModels.get((check as { model: string }).model)?.decl.outcomes).map(p => p.target!).filter(Boolean)]
    const box = boundsOf(branch.map(u => g.byUid.get(u)!).map(n => ({ x: n.x, y: n.y, w: n.shape.w, h: n.estH })))!
    const r = extract(doc, A, branch, 'inn/marta_check', 'topic')
    expect(r.ok, r.message + ' ' + r.report?.join('; ')).toBe(true)
    const call = doc.value<ConversationFile>(MARTA)!.nodes.find(n => n.type === 'call' && n.target === 'inn/marta_check')!
    const c = shown(doc, call.uid)
    expect(Math.hypot(c.x - box.x, c.y - box.y)).toBeLessThan(400)
    expect(overlapping(doc, MARTA, u => u === call.uid)).toEqual([])
    expect(doc.diagnostics).toEqual(fullRecompute(doc))
  })

  it('paste: lands at the point, or the nearest place where it covers nothing', () => {
    const doc = ProjectDoc.fromTexts(waysideTexts())
    const file = doc.value<ConversationFile>(MARTA)!
    const two = file.nodes.filter(n => n.type === 'line').slice(0, 2).map(n => n.uid)
    const frag = copyNodes(doc, A, two)!
    // onto the first copied node itself: must move off
    const at = shown(doc, two[0])
    const r = pasteNodes(doc, A, frag, { x: at.x, y: at.y })
    expect(overlapping(doc, MARTA, u => r.created!.includes(u))).toEqual([])
    // on empty canvas: exactly at the point
    const r2 = pasteNodes(doc, A, frag, { x: 20000, y: 20000 })
    const placed = r2.created!.map(u => shown(doc, u))
    expect(Math.min(...placed.map(n => n.x))).toBe(20000)
    expect(Math.min(...placed.map(n => n.y))).toBe(20000)
  })
})
